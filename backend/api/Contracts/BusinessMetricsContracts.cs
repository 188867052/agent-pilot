namespace AgentPilot.Api.Contracts;

/// <summary>AP-308：某个状态（看板列名）的停留时长统计（小时）。</summary>
public sealed record StatusDwellStat(
    string Status,
    long SampleCount,
    double AverageHours,
    double P50Hours,
    double P90Hours);

/// <summary>AP-308：当前各状态积压数量（按看板列）。</summary>
public sealed record BacklogBucket(
    string Status,
    string Category,
    int Count,
    int SortOrder);

/// <summary>AP-308：Agent 处理成功率与耗时按日趋势（UTC 日期）。</summary>
public sealed record AgentDailyTrend(
    string Date,
    int TotalRuns,
    int SuccessRuns,
    double SuccessRate,
    double AverageMinutes);

/// <summary>AP-308：业务指标面板聚合响应（状态停留时长 / 当前积压 / Agent 成功率与耗时趋势）。</summary>
public sealed record BusinessMetricsResponse(
    string? ProjectKey,
    int Days,
    DateTime GeneratedAtUtc,
    IReadOnlyList<StatusDwellStat> StatusDwell,
    IReadOnlyList<BacklogBucket> Backlog,
    int TotalBacklog,
    IReadOnlyList<AgentDailyTrend> AgentTrend,
    int AgentTotalRuns,
    int AgentSuccessRuns,
    double AgentSuccessRate,
    double AgentAverageMinutes);
