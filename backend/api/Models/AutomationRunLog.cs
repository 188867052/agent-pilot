namespace AgentPilot.Api.Models;

/// <summary>AP-164：定时任务运行记录（自动调度与手动触发均记录）。</summary>
public sealed class AutomationRunLog
{
    public long Id { get; set; }

    public required string TaskKey { get; set; }

    /// <summary>触发方式：auto（定时）/ manual（手动）。</summary>
    public required string Trigger { get; set; }

    public DateTime RanAtUtc { get; set; }

    public int AffectedCount { get; set; }

    public required string Message { get; set; }
}
