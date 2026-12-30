namespace AgentPilot.Api.Data;

public sealed class SqlPerformanceSummaryRow
{
    public long TotalExecutions { get; set; }
    public long FailedExecutions { get; set; }
    public double AverageMs { get; set; }
    public long P50Ms { get; set; }
    public long P95Ms { get; set; }
    public long P99Ms { get; set; }
    public long MaxMs { get; set; }
    public long SlowExecutions { get; set; }
    public int ObjectCount { get; set; }
}

public sealed class SqlPerformanceObjectRow
{
    public string ObjectType { get; set; } = "";
    public string ObjectName { get; set; } = "";
    public long Executions { get; set; }
    public long FailedExecutions { get; set; }
    public double AverageMs { get; set; }
    public long P50Ms { get; set; }
    public long P95Ms { get; set; }
    public long P99Ms { get; set; }
    public long MaxMs { get; set; }
    public long LastExecutedUnixMs { get; set; }
}

public sealed class SqlPerformanceExecutionRow
{
    public long ExecutedAtUnixMs { get; set; }
    public string ObjectType { get; set; } = "";
    public string ObjectName { get; set; } = "";
    public long DurationMs { get; set; }
    public bool Succeeded { get; set; }
    public string? Operation { get; set; }
    public string? ErrorMessage { get; set; }
}
