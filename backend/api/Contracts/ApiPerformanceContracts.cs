namespace AgentPilot.Api.Contracts;

public sealed record ApiPerformanceSummary(
    long TotalCalls,
    long FailedCalls,
    double AverageMs,
    long P50Ms,
    long P95Ms,
    long P99Ms,
    long MaxMs,
    long SlowCalls);

public sealed record ApiPerformanceEndpoint(
    string Method,
    string Path,
    long Calls,
    long FailedCalls,
    double AverageMs,
    long P50Ms,
    long P95Ms,
    long P99Ms,
    long MaxMs,
    DateTimeOffset LastSeenAtUtc);

public sealed record ApiPerformanceSlowRequest(
    DateTimeOffset RequestedAtUtc,
    string Method,
    string Path,
    string? QueryString,
    long DurationMs,
    int StatusCode);

public sealed record ApiPerformanceResponse(
    ApiPerformanceSummary Summary,
    IReadOnlyList<ApiPerformanceEndpoint> Endpoints,
    IReadOnlyList<ApiPerformanceSlowRequest> SlowRequests,
    bool Truncated,
    int Total,
    int Page,
    int PageSize,
    int TotalPages);
