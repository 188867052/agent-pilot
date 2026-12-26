namespace AgentPilot.Api.Models;

/// <summary>AP-211：页面下发给 Agent 的指令（开始工作 / 结束工作 / 发送指令），由 Agent 拉取并确认。</summary>
public sealed class AgentCommand
{
    public long Id { get; set; }

    public required string AgentName { get; set; }

    /// <summary>指令类型：start / stop / instruction。</summary>
    public required string CommandType { get; set; }

    /// <summary>指令内容（instruction 时必填）。</summary>
    public string? Message { get; set; }

    /// <summary>指令状态：pending（待领取）/ delivered（已领取）/ done（已完成）/ failed（失败）。</summary>
    public string Status { get; set; } = "pending";

    public int? CreatedByUserId { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    /// <summary>Agent 首次拉取 / 确认领取时间。</summary>
    public DateTime? ConsumedAtUtc { get; set; }

    /// <summary>Agent 执行完成时间。</summary>
    public DateTime? CompletedAtUtc { get; set; }

    /// <summary>Agent 回执结果或失败原因。</summary>
    public string? Result { get; set; }
}
