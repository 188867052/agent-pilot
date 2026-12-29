namespace AgentPilot.Api.Data;

/// <summary>
/// AP-301 返工：存储过程 [dbo].[spApiPerformance_GetOverview] 四个结果集的行模型。
/// 由 Dapper 按「结果集列名 = 属性名」（不区分大小写）自动映射，列名在
/// Migrations/StoredProcedures/spApiPerformance_GetOverview.sql 中显式 AS 成这些名字；
/// 改列名时同步改这里和结果集契约（Program.Startup / TestDatabase），不再手写 reader.GetXxx 逐列取值。
/// </summary>
public sealed class PerformanceSummaryRow
{
    public long TotalCalls { get; set; }
    public long FailedCalls { get; set; }
    public double AverageMs { get; set; }
    public long MaxMs { get; set; }
    public long SlowCalls { get; set; }
}

/// <summary>结果集 2：汇总分位数（P50 / P95 / P99，最近秩口径）。</summary>
public sealed class PerformancePercentileRow
{
    public long P50Ms { get; set; }
    public long P95Ms { get; set; }
    public long P99Ms { get; set; }
}

/// <summary>结果集 3：按接口聚合（Method + 路由路径分组）。</summary>
public sealed class PerformanceEndpointRow
{
    public string Method { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    public long Calls { get; set; }
    public long FailedCalls { get; set; }
    public double AverageMs { get; set; }
    public long P50Ms { get; set; }
    public long P95Ms { get; set; }
    public long P99Ms { get; set; }
    public long MaxMs { get; set; }
    public long LastSeenUnixMs { get; set; }
}

/// <summary>结果集 4：慢请求 Top10（耗时降序，同耗时按 Id 降序）。</summary>
public sealed class PerformanceSlowRequestRow
{
    public DateTimeOffset RequestedAtUtc { get; set; }
    public string Method { get; set; } = string.Empty;
    public string Path { get; set; } = string.Empty;
    public string? QueryString { get; set; }
    public long DurationMs { get; set; }
    public int StatusCode { get; set; }
}
