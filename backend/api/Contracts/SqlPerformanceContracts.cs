namespace AgentPilot.Api.Contracts;

public sealed record SqlPerformanceSummary(
    long TotalExecutions,
    long FailedExecutions,
    double AverageMs,
    long P50Ms,
    long P95Ms,
    long P99Ms,
    long MaxMs,
    long SlowExecutions,
    int ObjectCount);

public sealed record SqlPerformanceObject(
    string ObjectType,
    string ObjectName,
    long Executions,
    long FailedExecutions,
    double AverageMs,
    long P50Ms,
    long P95Ms,
    long P99Ms,
    long MaxMs,
    DateTimeOffset LastExecutedAtUtc);

public sealed record SqlPerformanceExecution(
    DateTimeOffset ExecutedAtUtc,
    string ObjectType,
    string ObjectName,
    long DurationMs,
    bool Succeeded,
    string? Operation,
    string? ErrorMessage);

public sealed record SqlPerformanceResponse(
    SqlPerformanceSummary Summary,
    IReadOnlyList<SqlPerformanceObject> Objects,
    IReadOnlyList<SqlPerformanceExecution> SlowExecutions,
    int Total,
    int Page,
    int PageSize,
    int TotalPages);
