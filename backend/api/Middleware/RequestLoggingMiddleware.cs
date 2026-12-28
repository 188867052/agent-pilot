using System.Diagnostics;
using System.IO.Compression;
using System.Text;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Mvc.Controllers;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Middleware;

/// <summary>
/// 统一请求日志与链路追踪：
/// - 透传或生成 X-Correlation-Id，写入响应头方便前端/客户端定位；
/// - 结构化记录 API 请求的状态码与耗时；
/// - 对 query 中的 token / 密码等敏感参数打码，避免凭据落盘。
/// </summary>
public sealed class RequestLoggingMiddleware(
    RequestDelegate next,
    ILogger<RequestLoggingMiddleware> logger,
    IOptions<AgentPilotOptions> options,
    ApiLogWriter apiLogWriter)
{
    public const string CorrelationIdHeader = "X-Correlation-Id";

    /// <summary>AP-251：链路追踪 ID 的上下文键与值校验/敏感 query 打码统一采用共享组件库的实现。</summary>
    public const string CorrelationIdItemKey = SharedKit.AspNetCore.Observability.RequestTelemetryMiddleware.CorrelationIdItemKey;

    public async Task InvokeAsync(HttpContext context)
    {
        var correlationId = ResolveCorrelationId(context.Request.Headers[CorrelationIdHeader]);
        context.Items[CorrelationIdItemKey] = correlationId;
        context.Response.Headers[CorrelationIdHeader] = correlationId;

        var settings = options.Value;
        var path = context.Request.Path.Value ?? "/";
        var isApiRequest = path.StartsWith("/api/", StringComparison.OrdinalIgnoreCase);
        var shouldLog = !settings.LogApiRequestsOnly || isApiRequest;

        if (!shouldLog)
        {
            await next(context);
            return;
        }

        var stopwatch = Stopwatch.StartNew();
        // AP-192：MCP 端点全部是 POST /api/mcp，只有请求体里才有 JSON-RPC 方法与工具名，
        // 因此在下游读取前先开启缓冲并只读探测一次。
        var isMcp = isApiRequest && IsMcpRequest(context.Request.Path);
        var mcp = isMcp
            ? await ProbeMcpBody(context)
            : (Method: (string?)null, Tool: (string?)null, Body: (string?)null);
        // AP-247：统计响应体大小；AP-272：仅 MCP 请求额外缓存最多 64K 响应正文供详情查看。
        CountingWriteStream? countingBody = null;
        var originalBody = context.Response.Body;
        if (isApiRequest)
        {
            countingBody = new CountingWriteStream(originalBody, captureBody: isMcp);
            context.Response.Body = countingBody;
        }
        try
        {
            await next(context);
        }
        finally
        {
            stopwatch.Stop();
            if (countingBody is not null)
                context.Response.Body = originalBody;
            var query = RedactQuery(context.Request.QueryString.Value, settings.SensitiveQueryKeys);
            if (isApiRequest)
            {
                var descriptor = context.GetEndpoint()?.Metadata.GetMetadata<ControllerActionDescriptor>();
                var routeTemplate = descriptor?.AttributeRouteInfo?.Template;
                var requestedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
                apiLogWriter.TryEnqueue(new ApiLog
                {
                    RequestedAtUtc = DateTimeOffset.FromUnixTimeMilliseconds(requestedAtUnixMs),
                    RequestedAtUnixMs = requestedAtUnixMs,
                    Method = Limit(context.Request.Method, 12),
                    Path = Limit(path, 500),
                    QueryString = string.IsNullOrEmpty(query) ? null : Limit(query, 1000),
                    RouteTemplate = string.IsNullOrWhiteSpace(routeTemplate)
                        ? null
                        : Limit(routeTemplate.StartsWith('/') ? routeTemplate : "/" + routeTemplate, 500),
                    StatusCode = context.Response.StatusCode,
                    DurationMs = stopwatch.ElapsedMilliseconds,
                    ResponseBytes = countingBody?.BytesWritten ?? 0,
                    Succeeded = context.Response.StatusCode is >= 200 and < 400,
                    McpMethod = string.IsNullOrWhiteSpace(mcp.Method) ? null : Limit(mcp.Method, 50),
                    McpTool = string.IsNullOrWhiteSpace(mcp.Tool) ? null : Limit(mcp.Tool, 80),
                    RequestBody = LimitBody(mcp.Body),
                    ResponseBody = isMcp ? LimitBody(countingBody?.GetCapturedText(context.Response.Headers.ContentEncoding.ToString())) : null
                });
            }
            logger.LogInformation(
                "HTTP {Method} {Path}{Query} -> {StatusCode} in {ElapsedMs}ms [{CorrelationId}]",
                context.Request.Method,
                path,
                query,
                context.Response.StatusCode,
                stopwatch.ElapsedMilliseconds,
                correlationId);
        }
    }

    private static string Limit(string value, int maxLength)
        => value.Length <= maxLength ? value : value[..maxLength];

    /// <summary>AP-272：请求/响应正文最多保存 64K 字符，避免日志表被单次大响应撑爆。</summary>
    private static string? LimitBody(string? value)
    {
        if (string.IsNullOrEmpty(value)) return null;
        const int maxLength = 64 * 1024;
        return value.Length <= maxLength ? value : value[..maxLength] + "\n…[正文已截断]";
    }

    /// <summary>AP-192：MCP 端点固定为 /api/mcp（允许尾部斜杠）。</summary>
    private static bool IsMcpRequest(PathString path)
        => path.StartsWithSegments("/api/mcp", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// AP-192：开启请求体缓冲后只读解析一次 JSON-RPC  body，取回方法名与工具名，
    /// 随后把流位置回卷，保证控制器仍能正常读取完整请求体。
    /// </summary>
    private static async Task<(string? Method, string? Tool, string? Body)> ProbeMcpBody(HttpContext context)
    {
        var request = context.Request;
        if (!HttpMethods.IsPost(request.Method) || request.ContentLength is 0)
            return (null, null, null);

        try
        {
            request.EnableBuffering();
            using var reader = new StreamReader(
                request.Body,
                Encoding.UTF8,
                detectEncodingFromByteOrderMarks: false,
                bufferSize: 8 * 1024,
                leaveOpen: true);
            var body = await reader.ReadToEndAsync();
            request.Body.Position = 0;
            var probe = McpRequestProbe.Probe(body);
            return (probe.Method, probe.Tool, body);
        }
        catch (Exception ex) when (ex is IOException or InvalidOperationException or OperationCanceledException)
        {
            // 探测只是给日志加信息，任何异常都不能影响 MCP 请求本身。
            try
            {
                if (request.Body.CanSeek) request.Body.Position = 0;
            }
            catch (IOException)
            {
                // 忽略：流已不可用，交给下游按原逻辑处理。
            }

            return (null, null, null);
        }
    }

    /// <summary>只接受安全字符，避免日志注入与超长请求头（共享组件库实现）。</summary>
    public static string ResolveCorrelationId(string? supplied)
        => SharedKit.AspNetCore.Observability.RequestTelemetryMiddleware.ResolveCorrelationId(supplied);

    /// <summary>对敏感 query 键的值打码，并保持其余查询参数可排查（共享组件库实现）。</summary>
    public static string RedactQuery(string? rawQuery, IEnumerable<string> sensitiveKeys)
        => SharedKit.AspNetCore.Observability.RequestTelemetryMiddleware.RedactQuery(rawQuery, sensitiveKeys);
}

public static class RequestLoggingMiddlewareExtensions
{
    public static IApplicationBuilder UseRequestLogging(this IApplicationBuilder app)
        => app.UseMiddleware<RequestLoggingMiddleware>();
}

/// <summary>
/// AP-247：透传式响应流，只累计实际写出的字节数，不缓冲响应内容，避免大响应占用内存。
/// </summary>
public sealed class CountingWriteStream(Stream inner, bool captureBody = false) : Stream
{
    private const int MaxCapturedChars = 64 * 1024;
    private readonly MemoryStream? _captured = captureBody ? new MemoryStream() : null;
    public long BytesWritten { get; private set; }

    /// <summary>AP-272：请求日志位于响应压缩中间件外层，捕获的可能是 gzip/br/deflate 字节；详情展示前必须解压。</summary>
    public string? GetCapturedText(string? contentEncoding)
    {
        if (_captured is null) return null;
        var bytes = _captured.GetBuffer().AsSpan(0, (int)_captured.Length);
        var encoding = (contentEncoding ?? string.Empty).Trim().ToLowerInvariant();
        if (encoding is "gzip" or "br" or "deflate")
        {
            using var input = new MemoryStream(bytes.ToArray());
            using var output = new MemoryStream();
            Stream decompressor = encoding switch
            {
                "gzip" => new GZipStream(input, CompressionMode.Decompress),
                "br" => new BrotliStream(input, CompressionMode.Decompress),
                _ => new DeflateStream(input, CompressionMode.Decompress)
            };
            using (decompressor)
            {
                var buffer = new byte[16 * 1024];
                int read;
                while (output.Length < MaxCapturedChars * 4 && (read = decompressor.Read(buffer)) > 0)
                    output.Write(buffer, 0, Math.Min(read, MaxCapturedChars * 4 - (int)output.Length));
            }
            bytes = output.GetBuffer().AsSpan(0, (int)output.Length);
        }
        var text = Encoding.UTF8.GetString(bytes);
        return text.Length <= MaxCapturedChars ? text : text[..MaxCapturedChars] + "\n…[正文已截断]";
    }

    private void Capture(ReadOnlySpan<byte> buffer)
    {
        if (_captured is null || _captured.Length >= MaxCapturedChars * 4) return;
        var remaining = MaxCapturedChars * 4 - (int)_captured.Length;
        _captured.Write(buffer[..Math.Min(buffer.Length, remaining)]);
    }

    public override bool CanRead => false;
    public override bool CanSeek => false;
    public override bool CanWrite => inner.CanWrite;
    public override long Length => throw new NotSupportedException();
    public override long Position
    {
        get => throw new NotSupportedException();
        set => throw new NotSupportedException();
    }

    public override void Flush() => inner.Flush();

    public override Task FlushAsync(CancellationToken cancellationToken) => inner.FlushAsync(cancellationToken);

    public override int Read(byte[] buffer, int offset, int count) => throw new NotSupportedException();

    public override long Seek(long offset, SeekOrigin origin) => throw new NotSupportedException();

    public override void SetLength(long value) => throw new NotSupportedException();

    public override void Write(byte[] buffer, int offset, int count)
    {
        inner.Write(buffer, offset, count);
        Capture(buffer.AsSpan(offset, count));
        BytesWritten += count;
    }

    public override void Write(ReadOnlySpan<byte> buffer)
    {
        inner.Write(buffer);
        Capture(buffer);
        BytesWritten += buffer.Length;
    }

    public override async Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        await inner.WriteAsync(buffer.AsMemory(offset, count), cancellationToken);
        Capture(buffer.AsSpan(offset, count));
        BytesWritten += count;
    }

    public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        await inner.WriteAsync(buffer, cancellationToken);
        Capture(buffer.Span);
        BytesWritten += buffer.Length;
    }
}
