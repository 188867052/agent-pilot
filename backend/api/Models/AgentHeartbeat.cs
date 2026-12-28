namespace AgentPilot.Api.Models;

/// <summary>
/// AP-281：Agent 心跳 / 工作状态上报记录。每次 heartbeat / report_agent_status 上报除刷新
/// <see cref="Agent"/> 上的当前状态外，还在此表落一条历史记录，用于追踪 Agent 状态上报情况。
/// </summary>
public sealed class AgentHeartbeat
{
    public long Id { get; set; }

    public long AgentId { get; set; }

    /// <summary>Agent 名称快照（便于按名称检索历史）。</summary>
    public required string AgentName { get; set; }

    /// <summary>本次上报的状态：idle / working / stopped。</summary>
    public required string Status { get; set; }

    /// <summary>本次上报时正在处理的工单编号（idle / stopped 时为空）。</summary>
    public string? CurrentIssueKey { get; set; }

    /// <summary>本次上报时的任务描述（idle / stopped 时为空）。</summary>
    public string? CurrentTask { get; set; }

    /// <summary>本次上报时的任务开始处理时间。</summary>
    public DateTime? WorkStartedAtUtc { get; set; }

    /// <summary>上报（心跳）时间。</summary>
    public DateTime ReportedAtUtc { get; set; }
}
