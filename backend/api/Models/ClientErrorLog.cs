namespace AgentPilot.Api.Models;

/// <summary>AP-306：前端上报的客户端错误（未捕获异常 / Promise 拒绝 / 接口失败）。</summary>
public sealed class ClientErrorLog
{
    public long Id { get; set; }

    /// <summary>错误来源：window.error / unhandledrejection / api / react。</summary>
    public required string Source { get; set; }

    /// <summary>错误摘要（截断到 500 字）。</summary>
    public required string Message { get; set; }

    /// <summary>调用栈（截断到 4000 字），可选。</summary>
    public string? Stack { get; set; }

    /// <summary>出错时的前端路由（pathname + search），截断到 300 字。</summary>
    public string? Route { get; set; }

    /// <summary>服务端响应头 X-Correlation-Id（接口失败时），可选。</summary>
    public string? CorrelationId { get; set; }

    /// <summary>接口失败时的 HTTP 状态码，可选。</summary>
    public int? StatusCode { get; set; }

    /// <summary>浏览器 User-Agent（截断到 500 字）。</summary>
    public string? UserAgent { get; set; }

    /// <summary>上报用户（未登录为空）。</summary>
    public int? UserId { get; set; }

    public DateTime CreatedAtUtc { get; set; }
}
