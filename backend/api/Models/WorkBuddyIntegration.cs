namespace AgentPilot.Api.Models;

/// <summary>AP-261：WorkBuddy 开放平台对接配置与 OAuth 2.1 令牌（单行表，Id 固定为 1）。</summary>
public sealed class WorkBuddyIntegration
{
    public int Id { get; set; }

    public string ClientId { get; set; } = string.Empty;

    public string ClientSecret { get; set; } = string.Empty;

    public string RedirectUri { get; set; } = string.Empty;

    public string? AccessToken { get; set; }

    public string? RefreshToken { get; set; }

    public DateTime? TokenExpiresAtUtc { get; set; }

    public string? OpenId { get; set; }

    /// <summary>最近一次发起授权时生成的 state，回调时校验并一次性清除。</summary>
    public string? OAuthState { get; set; }

    public DateTime? OAuthStateExpiresAtUtc { get; set; }

    public string? LastError { get; set; }

    public DateTime UpdatedAtUtc { get; set; }
}
