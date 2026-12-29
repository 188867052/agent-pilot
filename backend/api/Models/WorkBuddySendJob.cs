namespace AgentPilot.Api.Models;

/// <summary>
/// AP-296：WorkBuddy 任务下发改为异步作业。POST /api/workbuddy/send 只创建作业并立即返回，
/// 由后台 WorkBuddySendWorker 调用开放平台 / 本机桥接执行，结果回写本表，可轮询查询。
/// </summary>
public sealed class WorkBuddySendJob
{
    public const string StatusPending = "Pending";
    public const string StatusRunning = "Running";
    public const string StatusSucceeded = "Succeeded";
    public const string StatusFailed = "Failed";

    public long Id { get; set; }
    public string AgentName { get; set; } = string.Empty;
    public string Content { get; set; } = string.Empty;
    public string RedirectUri { get; set; } = string.Empty;
    public string Status { get; set; } = StatusPending;
    public string? Mode { get; set; }
    public string? MessageId { get; set; }
    public string? RequestId { get; set; }
    public string? Result { get; set; }
    public string? Error { get; set; }
    public long? CommandId { get; set; }
    public bool Queued { get; set; }
    public int CreatedByUserId { get; set; }
    public int Attempts { get; set; }
    public DateTime CreatedAtUtc { get; set; }
    public DateTime? StartedAtUtc { get; set; }
    public DateTime? FinishedAtUtc { get; set; }
}
