namespace JiraLite.Api.Contracts;

public sealed record ApiLogItem(
    long Id,
    DateTimeOffset RequestedAtUtc,
    string Method,
    string Path,
    string? QueryString,
    string? RouteTemplate,
    int StatusCode,
    long DurationMs,
    bool Succeeded);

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
