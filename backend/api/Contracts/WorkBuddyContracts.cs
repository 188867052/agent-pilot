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

/// <summary>AP-261：本机 WorkBuddy 本地助理在线状态。</summary>
public sealed record WorkBuddyStatusDto(bool Online, string? LastError);

/// <summary>本机任务桥接：本机 worker 回写队列任务结果。</summary>
public sealed record LocalTaskResultRequest(bool Success, string? Result, string? Error);

/// <summary>本机任务桥接：worker 领取到的队列任务。</summary>
public sealed record LocalTaskDto(long Id, string Instruction, int Attempts);
