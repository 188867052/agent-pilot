using System.Diagnostics;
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
    public const string CorrelationIdItemKey = "jl:correlation-id";
    private const int MaxLoggedQueryLength = 512;
    private const string Redacted = "***";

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
        var mcp = isApiRequest && IsMcpRequest(context.Request.Path)
            ? await ProbeMcpBody(context)
            : (Method: (string?)null, Tool: (string?)null);
        // AP-247：包一层只统计字节数的响应流（不缓存内容），记录本次响应体大小。
        CountingWriteStream? countingBody = null;
        var originalBody = context.Response.Body;
        if (isApiRequest)
        {
            countingBody = new CountingWriteStream(originalBody);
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
                    McpTool = string.IsNullOrWhiteSpace(mcp.Tool) ? null : Limit(mcp.Tool, 80)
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

    /// <summary>AP-192：MCP 端点固定为 /api/mcp（允许尾部斜杠）。</summary>
    private static bool IsMcpRequest(PathString path)
        => path.StartsWithSegments("/api/mcp", StringComparison.OrdinalIgnoreCase);

    /// <summary>
    /// AP-192：开启请求体缓冲后只读解析一次 JSON-RPC  body，取回方法名与工具名，
    /// 随后把流位置回卷，保证控制器仍能正常读取完整请求体。
    /// </summary>
    private static async Task<(string? Method, string? Tool)> ProbeMcpBody(HttpContext context)
    {
        var request = context.Request;
        if (!HttpMethods.IsPost(request.Method) || request.ContentLength is 0)
            return (null, null);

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
            return McpRequestProbe.Probe(body);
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

            return (null, null);
        }
    }

    /// <summary>只接受安全字符，避免日志注入与超长请求头。</summary>
    public static string ResolveCorrelationId(string? supplied)
    {
        if (!string.IsNullOrWhiteSpace(supplied) && supplied.Length <= 64
            && supplied.All(static c => char.IsLetterOrDigit(c) || c is '-' or '_' or '.'))
        {
            return supplied;
        }

        return Guid.NewGuid().ToString("N");
    }

    /// <summary>对敏感 query 键的值打码，并保持其余查询参数可排查。</summary>
    public static string RedactQuery(string? rawQuery, IEnumerable<string> sensitiveKeys)
    {
        if (string.IsNullOrEmpty(rawQuery) || rawQuery.Length <= 1)
            return string.Empty;

        var sensitive = new HashSet<string>(
            sensitiveKeys.Select(key => key.Trim()), StringComparer.OrdinalIgnoreCase);
        var pairs = rawQuery[1..].Split('&', StringSplitOptions.RemoveEmptyEntries);
        var builder = new StringBuilder();

        foreach (var pair in pairs)
        {
            var separator = pair.IndexOf('=');
            var key = separator >= 0 ? pair[..separator] : pair;
            var value = separator >= 0 ? pair[(separator + 1)..] : string.Empty;
            string decodedKey;
            try
            {
                decodedKey = Uri.UnescapeDataString(key.Replace('+', ' '));
            }
            catch (UriFormatException)
            {
                decodedKey = key;
            }

            if (builder.Length > 0) builder.Append('&');
            builder.Append(key);
            if (separator >= 0)
                builder.Append('=').Append(sensitive.Contains(decodedKey) ? Redacted : value);
        }

        var result = builder.ToString();
        return result.Length > MaxLoggedQueryLength
            ? result[..MaxLoggedQueryLength] + "…(truncated)"
            : result;
    }
}

public static class RequestLoggingMiddlewareExtensions
{
    public static IApplicationBuilder UseRequestLogging(this IApplicationBuilder app)
        => app.UseMiddleware<RequestLoggingMiddleware>();
}

/// <summary>
/// AP-247：透传式响应流，只累计实际写出的字节数，不缓冲响应内容，避免大响应占用内存。
/// </summary>
public sealed class CountingWriteStream(Stream inner) : Stream
{
    public long BytesWritten { get; private set; }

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
        BytesWritten += count;
    }

    public override void Write(ReadOnlySpan<byte> buffer)
    {
        inner.Write(buffer);
        BytesWritten += buffer.Length;
    }

    public override async Task WriteAsync(byte[] buffer, int offset, int count, CancellationToken cancellationToken)
    {
        await inner.WriteAsync(buffer.AsMemory(offset, count), cancellationToken);
        BytesWritten += count;
    }

    public override async ValueTask WriteAsync(ReadOnlyMemory<byte> buffer, CancellationToken cancellationToken = default)
    {
        await inner.WriteAsync(buffer, cancellationToken);
        BytesWritten += buffer.Length;
    }
}
