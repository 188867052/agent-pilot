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
    string CallbackPath);

/// <summary>AP-261：保存 WorkBuddy 开放平台应用凭据（client_secret 留空表示保持原值）。</summary>
public sealed record SaveWorkBuddyConfigRequest(
    [MaxLength(200)] string? ClientId,
    [MaxLength(500)] string? ClientSecret,
    [MaxLength(500)] string? RedirectUri);

/// <summary>AP-261：WorkBuddy 授权地址与防 CSRF state。</summary>
public sealed record WorkBuddyAuthorizeUrlDto(string AuthorizeUrl, string State);

/// <summary>AP-261：向本机 WorkBuddy 本地助理下发一条文本任务指令。</summary>
public sealed record WorkBuddySendRequest(
    [Required, MaxLength(1000)] string Content,
    [MaxLength(120)] string? AgentName);

/// <summary>AP-261：下发结果（成功返回 message_id；失败给出原因；commandId 对应 Agent 指令记录）。</summary>
public sealed record WorkBuddySendResultDto(
    bool Success,
    string? MessageId,
    string? Error,
    long? CommandId,
    string? RequestId);

/// <summary>AP-261：本机 WorkBuddy 本地助理在线状态。</summary>
public sealed record WorkBuddyStatusDto(bool Online, string? LastError);
