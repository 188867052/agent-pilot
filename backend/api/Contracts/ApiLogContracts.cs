namespace AgentPilot.Api.Contracts;

public sealed record ApiLogItem(
    long Id,
    DateTimeOffset RequestedAtUtc,
    string Method,
    string Path,
    string? QueryString,
    string? RouteTemplate,
    int StatusCode,
    long DurationMs,
    long ResponseBytes,
    bool Succeeded,
    string? McpMethod,
    string? McpTool,
    string? CallerIdentity);

public sealed record ApiLogStats(
    long TotalCalls,
    long FailedCalls,
    double AverageDurationMs,
    long CallsToday);

public sealed record ApiLogPageResponse(
    IReadOnlyList<ApiLogItem> Items,
    long Total,
    int Page,
    int PageSize,
    int TotalPages,
    ApiLogStats Stats);

/// <summary>AP-182：清理日志结果，Deleted 为实际删除条数。AP-198：Scope 标明清理范围（api=全部接口，mcp=仅 MCP 调用）。</summary>
public sealed record ApiLogCleanupResult(string Range, long Deleted, string Scope = "api");

/// <summary>AP-272：单条 MCP 调用的请求/响应详情，仅在点击日志行时按需读取。</summary>
public sealed record ApiLogPayloadResponse(long Id, string? RequestBody, string? ResponseBody);
