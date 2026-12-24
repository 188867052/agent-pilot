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
    bool Succeeded,
    string? McpMethod,
    string? McpTool);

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

/// <summary>AP-182：清理日志结果，Deleted 为实际删除条数。</summary>
public sealed record ApiLogCleanupResult(string Range, long Deleted);
