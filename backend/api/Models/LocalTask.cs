namespace AgentPilot.Api.Models;

/// <summary>本机任务桥接队列：frp 直连不可用时暂存指令，由本机 worker 轮询领取并回写结果。</summary>
public sealed class LocalTask
{
    public const string StatusPending = "Pending";
    public const string StatusClaimed = "Claimed";
    public const string StatusDone = "Done";
    public const string StatusFailed = "Failed";

    public long Id { get; set; }

    public string Instruction { get; set; } = string.Empty;

    public string Status { get; set; } = StatusPending;

    public string? Result { get; set; }

    public string? Error { get; set; }

    public int? CreatedByUserId { get; set; }

    public long? AgentCommandId { get; set; }

    public int Attempts { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    public DateTime? ClaimedAtUtc { get; set; }

    public DateTime? FinishedAtUtc { get; set; }
}
