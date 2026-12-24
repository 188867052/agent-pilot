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
        try
        {
            await next(context);
        }
        finally
        {
            stopwatch.Stop();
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
                    Succeeded = context.Response.StatusCode is >= 200 and < 400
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
