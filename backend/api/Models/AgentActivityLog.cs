namespace AgentPilot.Api.Models;

/// <summary>AP-220：Agent 处理日志（记录哪个 Agent 在何时处理了哪个项目的工单）。</summary>
public sealed class AgentActivityLog
{
    public long Id { get; set; }

    public required string ProjectName { get; set; }

    public required string AgentName { get; set; }

    /// <summary>关联工单编号（如 AP-220），可选。</summary>
    public string? IssueKey { get; set; }

    /// <summary>处理完成时间（登记时间）。</summary>
    public DateTime ProcessedAtUtc { get; set; }

    public DateTime StartedAtUtc { get; set; }

    public DateTime FinishedAtUtc { get; set; }

    /// <summary>处理说明 / 结果摘要，可选。</summary>
    public string? Summary { get; set; }

    public int? ReportedByUserId { get; set; }

    public DateTime CreatedAtUtc { get; set; }
}
