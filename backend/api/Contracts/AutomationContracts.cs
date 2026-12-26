namespace AgentPilot.Api.Contracts;

/// <summary>AP-164：单条定时任务运行日志。</summary>
public sealed record AutomationRunLogDto(
    long Id,
    string Trigger,
    DateTime RanAtUtc,
    int AffectedCount,
    string Message);

/// <summary>AP-164：唯一定时任务（超时未更新 In Progress 自动回退）的状态与配置。</summary>
public sealed record AutomationTaskStateDto(
    bool Enabled,
    int ThresholdHours,
    int StaleCount,
    DateTime? LastRunAtUtc,
    int? LastAffectedCount,
    IReadOnlyList<AutomationRunLogDto> Logs);

/// <summary>WS-30：运行日志分页结果。</summary>
public sealed record AutomationRunLogPageDto(
    IReadOnlyList<AutomationRunLogDto> Items,
    int Total,
    int Page,
    int PageSize);

/// <summary>WS-30：清理运行日志的结果。</summary>
public sealed record AutomationLogCleanupResultDto(
    int DeletedCount,
    string Message);

/// <summary>AP-164：修改定时任务配置（是否启用、超时小时数）。</summary>
public sealed record UpdateAutomationTaskRequest(bool Enabled, int ThresholdHours);

/// <summary>AP-164：手动触发/自动调度的执行结果。</summary>
public sealed record AutomationRunResultDto(
    bool Executed,
    int AffectedCount,
    string Message,
    IReadOnlyList<string> AffectedIssues,
    AutomationTaskStateDto State);
