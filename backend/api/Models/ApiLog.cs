namespace AgentPilot.Api.Models;

/// <summary>API 请求耗时样本，用于全局设置页的响应速度统计。</summary>
public sealed class ApiLog
{
    public long Id { get; set; }
    public DateTimeOffset RequestedAtUtc { get; set; }
    public long RequestedAtUnixMs { get; set; }
    public required string Method { get; set; }
    public required string Path { get; set; }
    public string? QueryString { get; set; }
    public string? RouteTemplate { get; set; }
    public int StatusCode { get; set; }
    public long DurationMs { get; set; }

    /// <summary>AP-247：本次响应写出的响应体字节数，用于在日志里展示 response 大小（KB）。</summary>
    public long ResponseBytes { get; set; }

    public bool Succeeded { get; set; }

    /// <summary>AP-192：仅 MCP 端点（/api/mcp）有值，记录本次请求里的 JSON-RPC 方法（如 tools/call）。</summary>
    public string? McpMethod { get; set; }

    /// <summary>AP-192：仅 MCP tools/call 有值，记录被调用的 MCP 工具名（如 add_comment）。</summary>
    public string? McpTool { get; set; }

    /// <summary>AP-287：调用者身份（认证用户显示名与邮箱，以及 MCP 客户端标识），用于区分不同 Agent 的调用。</summary>
    public string? CallerIdentity { get; set; }

    /// <summary>AP-272：MCP 请求体，最多保存 64K 字符，超出时附加截断提示。</summary>
    public string? RequestBody { get; set; }

    /// <summary>AP-272：MCP 响应体，最多保存 64K 字符，超出时附加截断提示。</summary>
    public string? ResponseBody { get; set; }
}
