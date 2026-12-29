using System.ComponentModel.DataAnnotations;

namespace AgentPilot.Api.Contracts;

/// <summary>AP-261：WorkBuddy 开放平台对接配置状态（不回传 client_secret / access_token）。</summary>
public sealed record WorkBuddyConfigDto(
    string ClientId,
    bool HasClientSecret,
    string RedirectUri,
    bool Authorized,
    string? OpenId,
    DateTime? TokenExpiresAtUtc,
    string? LastError,
    bool? Online,
    string ApiBaseUrl,
    string RequiredScope,
    string CallbackPath,
    string LocalApiBaseUrl = "",
    bool HasLocalApiToken = false,
    bool? LocalApiOnline = null);

/// <summary>AP-261：保存 WorkBuddy 配置（client_secret / localApiToken 留空表示保持原值）。</summary>
public sealed record SaveWorkBuddyConfigRequest(
    [MaxLength(200)] string? ClientId,
    [MaxLength(500)] string? ClientSecret,
    [MaxLength(500)] string? RedirectUri,
    [MaxLength(500)] string? LocalApiBaseUrl = null,
    [MaxLength(500)] string? LocalApiToken = null);

/// <summary>AP-261：WorkBuddy 授权地址与防 CSRF state。</summary>
public sealed record WorkBuddyAuthorizeUrlDto(string AuthorizeUrl, string State);

/// <summary>AP-261：向本机 WorkBuddy 本地助理下发一条文本任务指令。</summary>
public sealed record WorkBuddySendRequest(
    [Required, MaxLength(1000)] string Content,
    [MaxLength(120)] string? AgentName);

/// <summary>
/// AP-261：下发结果。mode=frp 表示经 frp 直连本机任务 API 并返回执行结果；mode=queue 表示 frp 不通已入队等待本机 worker 领取。
/// </summary>
public sealed record WorkBuddySendResultDto(
    bool Success,
    string? MessageId,
    string? Error,
    long? CommandId,
    string? RequestId,
    string? Mode = null,
    bool Queued = false,
    string? Result = null);

/// <summary>AP-296：WorkBuddy 异步下发作业（POST /api/workbuddy/send 立即返回，可轮询 GET /api/workbuddy/send/{id}）。</summary>
public sealed record WorkBuddySendJobDto(
    long Id,
    string AgentName,
    string Status,
    string? Mode,
    string? MessageId,
    string? RequestId,
    long? CommandId,
    bool Queued,
    string? Result,
    string? Error,
    DateTime CreatedAtUtc,
    DateTime? StartedAtUtc,
    DateTime? FinishedAtUtc);

/// <summary>AP-261：本机 WorkBuddy 本地助理在线状态。</summary>
public sealed record WorkBuddyStatusDto(bool Online, string? LastError);

/// <summary>本机任务桥接：本机 worker 回写队列任务结果。</summary>
public sealed record LocalTaskResultRequest(bool Success, string? Result, string? Error);

/// <summary>本机任务动作：供本机 CLI 凭 X-Task-Token 读取/更新工单（get_issue / move / comment）。</summary>
public sealed record LocalTaskActionRequest(
    string? Action,
    string? IssueKey,
    int? UserId = null,
    string? Status = null,
    int? ColumnId = null,
    string? Body = null);

/// <summary>本机任务动作返回：Message 为人类可读说明，Issue 为动作完成后的工单快照。</summary>
public sealed record LocalTaskActionResponseDto(bool Ok, string Message, object? Issue = null);

/// <summary>工单快照（本机任务动作用）：描述为纯文本，评论按时间正序。</summary>
public sealed record LocalTaskIssueSnapshotDto(
    string Key,
    string Title,
    string Status,
    string StatusCategory,
    int ColumnId,
    string ProjectKey,
    string ProjectName,
    string Type,
    string Priority,
    string? Assignee,
    bool AutoExecute,
    string Description,
    IReadOnlyList<LocalTaskIssueCommentDto> Comments,
    IReadOnlyList<string> Attachments);

public sealed record LocalTaskIssueCommentDto(string Author, DateTime CreatedAtUtc, string Body);

/// <summary>本机任务桥接：worker 领取到的队列任务。</summary>
public sealed record LocalTaskDto(long Id, string Instruction, int Attempts);
