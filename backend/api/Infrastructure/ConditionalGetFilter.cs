using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Filters;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-167：GET JSON 接口统一条件请求（ETag + If-None-Match → 304）。
/// 高频轮询接口（项目/看板/列表/详情/评论/日志等）在数据未变化时只返回 304，不再重复传输响应体。
/// ETag 基于未压缩的 JSON 字节计算并使用弱校验（W/"..."），与响应压缩（gzip/br）互不影响。
/// </summary>
public sealed class ConditionalGetFilter : IResultFilter
{
    /// <summary>与 MVC AddJsonOptions 保持一致的序列化选项（Web 默认 + 枚举字符串）。</summary>
    public static readonly JsonSerializerOptions SerializerOptions = CreateSerializerOptions();

    public void OnResultExecuting(ResultExecutingContext context)
    {
        if (!HttpMethods.IsGet(context.HttpContext.Request.Method)) return;
        if (context.Result is not ObjectResult objectResult) return;
        if (objectResult.StatusCode is not null and not StatusCodes.Status200OK) return;
        if (objectResult.Value is null) return;

        var response = context.HttpContext.Response;
        if (response.HasStarted || response.Headers.ContainsKey("ETag")) return;

        var bytes = objectResult.Value is JsonElement
            ? JsonSerializer.SerializeToUtf8Bytes(objectResult.Value, SerializerOptions)
            : JsonSerializer.SerializeToUtf8Bytes(objectResult.Value, objectResult.Value.GetType(), SerializerOptions);
        var etag = ComputeETag(bytes);

        response.Headers.ETag = etag;
        response.Headers.CacheControl = "private, no-cache";
        response.Headers.Append("Vary", "Accept-Encoding");

        if (IsNotModified(context.HttpContext.Request.Headers.IfNoneMatch.ToString(), etag))
        {
            context.Result = new StatusCodeResult(StatusCodes.Status304NotModified);
            return;
        }

        context.Result = new JsonBytesResult(bytes, etag);
    }

    public void OnResultExecuted(ResultExecutedContext context)
    {
    }

    private static JsonSerializerOptions CreateSerializerOptions()
    {
        var options = new JsonSerializerOptions(JsonSerializerDefaults.Web);
        options.Converters.Add(new JsonStringEnumConverter());
        return options;
    }

    /// <summary>生成弱 ETag：W/"&lt;JSON 字节 SHA-256 前 16 字节的十六进制&gt;"。</summary>
    public static string ComputeETag(byte[] payload)
    {
        Span<byte> hash = stackalloc byte[32];
        SHA256.HashData(payload, hash);
        return "W/\"" + Convert.ToHexString(hash[..16]).ToLowerInvariant() + "\"";
    }

    /// <summary>按 RFC 9110 的弱比较判断 If-None-Match 是否命中（支持 * 与逗号分隔的多个标签）。</summary>
    public static bool IsNotModified(string? ifNoneMatch, string etag)
    {
        if (string.IsNullOrWhiteSpace(ifNoneMatch)) return false;
        var target = Normalize(etag);
        foreach (var part in ifNoneMatch.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (part == "*") return true;
            if (Normalize(part) == target) return true;
        }
        return false;
    }

    private static string Normalize(string tag)
    {
        var value = tag.Trim();
        if (value.StartsWith("W/", StringComparison.OrdinalIgnoreCase)) value = value[2..].Trim();
        return value;
    }

    /// <summary>直接写出已序列化的 JSON 字节，避免为计算 ETag 之后再序列化一次。</summary>
    private sealed class JsonBytesResult(byte[] payload, string etag) : IActionResult
    {
        public async Task ExecuteResultAsync(ActionContext context)
        {
            var response = context.HttpContext.Response;
            response.StatusCode = StatusCodes.Status200OK;
            response.ContentType = "application/json; charset=utf-8";
            response.Headers.ETag = etag;
            response.ContentLength = payload.Length;
            await response.Body.WriteAsync(payload, context.HttpContext.RequestAborted);
        }
    }
}
