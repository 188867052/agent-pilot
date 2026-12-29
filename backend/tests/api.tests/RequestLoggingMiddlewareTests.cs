using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Middleware;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Tests;

public sealed class RequestLoggingMiddlewareTests
{
    [Fact]
    public void ResolveCorrelationId_PreservesSafeValueAndRejectsUnsafe()
    {
        Assert.Equal("trace-001.A_B", RequestLoggingMiddleware.ResolveCorrelationId("trace-001.A_B"));

        foreach (var unsafeValue in new[] { "", "   ", "bad id\r\nX-Injected: 1", new string('a', 65) })
        {
            var generated = RequestLoggingMiddleware.ResolveCorrelationId(unsafeValue);
            Assert.Equal(32, generated.Length);
            Assert.All(generated, c => Assert.True(char.IsLetterOrDigit(c) || c == '-' || c == '_' || c == '.'));
        }
    }

    [Fact]
    public void RedactQuery_MasksSensitiveValuesAndKeepsOthers()
    {
        var redacted = RequestLoggingMiddleware.RedactQuery(
            "?token=secret.jwt&page=2&clientSecret=top-secret&ticket=T1",
            new AgentPilotOptions().SensitiveQueryKeys);

        Assert.Equal("token=***&page=2&clientSecret=***&ticket=***", redacted);
        Assert.Equal(string.Empty, RequestLoggingMiddleware.RedactQuery(null, []));
    }

    [Fact]
    public async Task InvokeAsync_WritesCorrelationIdAndMasksCredentialsInLogs()
    {
        var logger = new CapturingLogger();
        var middleware = new RequestLoggingMiddleware(
            http =>
            {
                http.Response.StatusCode = 200;
                return http.Response.StartAsync();
            },
            logger,
            Options.Create(new AgentPilotOptions()),
            CreateLogWriter());
        var context = new DefaultHttpContext();
        context.Request.Method = "GET";
        context.Request.Path = "/api/attachments/1/download";
        context.Request.QueryString = new QueryString("?token=SUPER_SECRET_VALUE&page=1");
        context.Request.Headers[RequestLoggingMiddleware.CorrelationIdHeader] = "trace-001";

        await middleware.InvokeAsync(context);

        Assert.Equal("trace-001", context.Response.Headers[RequestLoggingMiddleware.CorrelationIdHeader].ToString());
        var message = Assert.Single(logger.Messages);
        Assert.Contains("trace-001", message);
        Assert.Contains("token=***", message);
        Assert.Contains("page=1", message);
        Assert.DoesNotContain("SUPER_SECRET_VALUE", message);
    }

    [Fact]
    public async Task InvokeAsync_SkipsNonApiLogsWhenConfigured()
    {
        var logger = new CapturingLogger();
        var middleware = new RequestLoggingMiddleware(
            _ => Task.CompletedTask,
            logger,
            Options.Create(new AgentPilotOptions()),
            CreateLogWriter());
        var context = new DefaultHttpContext();
        context.Request.Path = "/assets/index.js";

        await middleware.InvokeAsync(context);

        Assert.Empty(logger.Messages);
        Assert.False(string.IsNullOrEmpty(
            context.Response.Headers[RequestLoggingMiddleware.CorrelationIdHeader].ToString()));
    }

    [Fact]
    public async Task InvokeAsync_AP192_LogsMcpMethodAndToolAndKeepsBodyReadable()
    {
        await using var database = await TestDatabase.CreateAsync();
        var services = new ServiceCollection();
        services.AddSingleton<AppDbContext>(_ => database.CreateContext());
        await using var provider = services.BuildServiceProvider();
        var writer = new ApiLogWriter(
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<ApiLogWriter>.Instance);
        await writer.StartAsync(CancellationToken.None);

        const string payload = """
            {"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"add_comment","arguments":{"issueId":2851}}}
            """;
        string? bodySeenByEndpoint = null;
        var middleware = new RequestLoggingMiddleware(
            async http =>
            {
                // 中间件做过只读探测后，控制器必须仍能读到完整请求体。
                using var reader = new StreamReader(http.Request.Body);
                bodySeenByEndpoint = await reader.ReadToEndAsync(CancellationToken.None);
                http.Response.StatusCode = 200;
                await http.Response.StartAsync(CancellationToken.None);
                await http.Response.Body.WriteAsync(System.Text.Encoding.UTF8.GetBytes("{\"ok\":true}"), CancellationToken.None);
            },
            new CapturingLogger(),
            Options.Create(new AgentPilotOptions()),
            writer);
        var context = new DefaultHttpContext();
        context.Request.Method = "POST";
        context.Request.Path = "/api/mcp";
        context.Request.ContentType = "application/json";
        context.Request.ContentLength = System.Text.Encoding.UTF8.GetByteCount(payload);
        context.Request.Body = new MemoryStream(System.Text.Encoding.UTF8.GetBytes(payload));

        await middleware.InvokeAsync(context);

        Assert.Equal(payload, bodySeenByEndpoint);

        ApiLog? logged = null;
        var deadline = DateTimeOffset.UtcNow.AddSeconds(5);
        while (logged is null && DateTimeOffset.UtcNow < deadline)
        {
            await Task.Delay(50, CancellationToken.None);
            await using var probe = database.CreateContext();
            logged = await probe.ApiLogs.AsNoTracking()
                .Where(log => log.Path == "/api/mcp")
                .OrderByDescending(log => log.Id)
                .FirstOrDefaultAsync(CancellationToken.None);
        }

        Assert.NotNull(logged);
        Assert.Equal("tools/call", logged!.McpMethod);
        Assert.Equal("add_comment", logged.McpTool);
        // AP-296：MCP 正文拆到 ApiLogPayloads 表，主表不再存大字段；旧测试读取正文表核对。
        Assert.Null(logged.RequestBody);
        Assert.Null(logged.ResponseBody);
        await using var payloadProbe = database.CreateContext();
        var payloadRow = await payloadProbe.ApiLogPayloads.AsNoTracking()
            .SingleAsync(item => item.ApiLogId == logged.Id, CancellationToken.None);
        Assert.Equal(payload, payloadRow.RequestBody);
        Assert.Equal("{\"ok\":true}", payloadRow.ResponseBody);
        await writer.StopAsync(CancellationToken.None);
    }

    [Fact]
    public async Task InvokeAsync_AP247_LogsResponseBodyBytesAndKeepsResponseContent()
    {
        await using var database = await TestDatabase.CreateAsync();
        var services = new ServiceCollection();
        services.AddSingleton<AppDbContext>(_ => database.CreateContext());
        await using var provider = services.BuildServiceProvider();
        var writer = new ApiLogWriter(
            provider.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<ApiLogWriter>.Instance);
        await writer.StartAsync(CancellationToken.None);

        var payload = System.Text.Encoding.UTF8.GetBytes("{\"status\":\"ok\",\"size\":2048}");
        var originalBody = new MemoryStream();
        var middleware = new RequestLoggingMiddleware(
            async http =>
            {
                http.Response.StatusCode = 200;
                await http.Response.Body.WriteAsync(payload, CancellationToken.None);
            },
            new CapturingLogger(),
            Options.Create(new AgentPilotOptions()),
            writer);
        var context = new DefaultHttpContext();
        context.Request.Method = "POST";
        context.Request.Path = "/api/mcp";
        context.Response.Body = originalBody;

        await middleware.InvokeAsync(context);

        // 响应内容原样透传，不能被统计流吞掉。
        Assert.Equal(payload, originalBody.ToArray());

        ApiLog? logged = null;
        var deadline = DateTimeOffset.UtcNow.AddSeconds(5);
        while (logged is null && DateTimeOffset.UtcNow < deadline)
        {
            await Task.Delay(50, CancellationToken.None);
            await using var probe = database.CreateContext();
            logged = await probe.ApiLogs.AsNoTracking()
                .Where(log => log.Path == "/api/mcp")
                .OrderByDescending(log => log.Id)
                .FirstOrDefaultAsync(CancellationToken.None);
        }

        Assert.NotNull(logged);
        Assert.Equal(payload.Length, logged!.ResponseBytes);
        // AP-296：MCP 响应正文拆分到 ApiLogPayloads。
        Assert.Null(logged.ResponseBody);
        await using var payloadProbe = database.CreateContext();
        var payloadRow = await payloadProbe.ApiLogPayloads.AsNoTracking()
            .SingleAsync(item => item.ApiLogId == logged.Id, CancellationToken.None);
        Assert.Equal("{\"status\":\"ok\",\"size\":2048}", payloadRow.ResponseBody);
        await writer.StopAsync(CancellationToken.None);
    }

    [Fact]
    public void CountingWriteStream_AP272_DecodesCompressedResponseForLogDetail()
    {
        const string text = "{\"result\":\"压缩响应可读\"}";
        using var compressed = new MemoryStream();
        using (var gzip = new System.IO.Compression.GZipStream(compressed, System.IO.Compression.CompressionMode.Compress, leaveOpen: true))
            gzip.Write(System.Text.Encoding.UTF8.GetBytes(text));
        var output = new MemoryStream();
        var stream = new CountingWriteStream(output, captureBody: true);
        stream.Write(compressed.ToArray(), 0, (int)compressed.Length);

        Assert.Equal(text, stream.GetCapturedText("gzip"));
        Assert.Equal(compressed.ToArray(), output.ToArray());
    }

    [Fact]
    public async Task InvokeAsync_AP192_LeavesNonMcpRequestWithoutMcpColumns()
    {
        var middleware = new RequestLoggingMiddleware(
            http =>
            {
                http.Response.StatusCode = 204;
                return Task.CompletedTask;
            },
            new CapturingLogger(),
            Options.Create(new AgentPilotOptions()),
            CreateLogWriter());
        var context = new DefaultHttpContext();
        context.Request.Method = "POST";
        context.Request.Path = "/api/issues/2851/comments";
        context.Request.Body = new MemoryStream(System.Text.Encoding.UTF8.GetBytes("{\"body\":\"hi\"}"));

        await middleware.InvokeAsync(context);

        Assert.Equal(204, context.Response.StatusCode);
    }

    [Theory]
    [InlineData(null, null, null)]
    [InlineData("", null, null)]
    [InlineData("not json", null, null)]
    [InlineData("""{"jsonrpc":"2.0","method":"initialize","id":1}""", "initialize", null)]
    [InlineData("""{"jsonrpc":"2.0","method":"notifications/initialized"}""", "notifications/initialized", null)]
    [InlineData("""{"jsonrpc":"2.0","id":2,"method":"tools/list","params":{}}""", "tools/list", null)]
    [InlineData("""{"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"move_issue"}}""", "tools/call", "move_issue")]
    [InlineData("""{"jsonrpc":"2.0","id":4,"method":"tools/call"}""", "tools/call", null)]
    [InlineData(
        """[{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"move_issue"}},{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"add_comment"}}]""",
        "tools/call",
        "move_issue,add_comment")]
    [InlineData(
        """[{"jsonrpc":"2.0","id":1,"method":"tools/call","params":{"name":"whoami"}},{"jsonrpc":"2.0","id":2,"method":"tools/call","params":{"name":"whoami"}}]""",
        "tools/call",
        "whoami")]
    public void McpRequestProbe_ExtractsMethodAndToolName(string? json, string? expectedMethod, string? expectedTool)
        => Assert.Equal((expectedMethod, expectedTool), McpRequestProbe.Probe(json));

    private static ApiLogWriter CreateLogWriter()
    {
        var services = new ServiceCollection().BuildServiceProvider();
        return new ApiLogWriter(
            services.GetRequiredService<IServiceScopeFactory>(),
            NullLogger<ApiLogWriter>.Instance);
    }

    private sealed class CapturingLogger : ILogger<RequestLoggingMiddleware>
    {
        public List<string> Messages { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;
        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(
            LogLevel logLevel,
            EventId eventId,
            TState state,
            Exception? exception,
            Func<TState, Exception?, string> formatter)
            => Messages.Add(formatter(state, exception));
    }
}
