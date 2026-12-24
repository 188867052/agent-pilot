namespace AgentPilot.Api.Models;

/// <summary>AP-164：服务管理定时任务配置（单行表，仅一条记录，Id 固定为 1）。</summary>
public sealed class AutomationSetting
{
    public const int SingletonId = 1;

    public int Id { get; set; }

    /// <summary>是否启用「超时未更新 In Progress 自动回退」定时任务。</summary>
    public bool StaleIssueEnabled { get; set; } = true;

    /// <summary>超过多少小时没有更新的 In Progress issue 会被自动刷回 To Do。</summary>
    public int StaleIssueThresholdHours { get; set; } = 3;

    public DateTime UpdatedAtUtc { get; set; }
}
