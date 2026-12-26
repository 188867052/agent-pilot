namespace AgentPilot.Api.Models;

/// <summary>AP-211：受管 Agent 的实时状态（状态、当前处理任务、处理开始时间与最后心跳）。</summary>
public sealed class Agent
{
    public long Id { get; set; }

    /// <summary>Agent 唯一名称（如 Work Buddy / 千问Go-3号）。</summary>
    public required string Name { get; set; }

    /// <summary>Agent 类型 / 运行端（如 WorkBuddy / 千问Go / Cloud）。</summary>
    public string AgentType { get; set; } = "General";

    /// <summary>最近一次上报的状态：idle / working / stopped；离线由心跳时间在查询时计算。</summary>
    public string Status { get; set; } = "idle";

    /// <summary>当前处理的工单编号（如 AP-211），可选。</summary>
    public string? CurrentIssueKey { get; set; }

    /// <summary>当前任务描述，可选。</summary>
    public string? CurrentTask { get; set; }

    /// <summary>当前任务开始处理时间，用于计算处理时长。</summary>
    public DateTime? WorkStartedAtUtc { get; set; }

    /// <summary>最近一次心跳 / 状态上报时间。</summary>
    public DateTime LastHeartbeatAtUtc { get; set; }

    public int? RegisteredByUserId { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    public DateTime UpdatedAtUtc { get; set; }
}
