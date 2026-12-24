using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Middleware;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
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
