using System.Net.Http.Json;
using Microsoft.Extensions.Caching.Memory;

namespace JiraLite.Api.Services;

/// <summary>
/// 校验 SSO 签发的 token 背后的会话是否仍然有效。
/// 会话撤销后所有接入系统的 token 一起失效；本地密码登录的 token 不带 sso_sid，不受影响。
/// </summary>
public sealed class SsoSessionValidator(
    IHttpClientFactory httpFactory,
    IConfiguration configuration,
    IMemoryCache cache,
    ILogger<SsoSessionValidator> logger)
{
    private const string CachePrefix = "sso-session:";
    private static readonly TimeSpan CacheTtl = TimeSpan.FromSeconds(5);

    public async Task<bool> IsActiveAsync(string sessionHash, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionHash))
            return false;

        var key = CachePrefix + sessionHash;
        if (cache.TryGetValue(key, out bool cached))
            return cached;

        bool active;
        try
        {
            var server = configuration["Sso:ServerUrl"]?.TrimEnd('/') ?? "http://localhost:5083";
            var clientId = configuration["Sso:ClientId"] ?? "jira";
            var secret = configuration["Sso:ClientSecret"] ?? string.Empty;
            using var response = await httpFactory.CreateClient().PostAsJsonAsync(
                $"{server}/api/sso/sessions/check",
                new { clientId, clientSecret = secret, sessionHash },
                cancellationToken);
            var result = response.IsSuccessStatusCode
                ? await response.Content.ReadFromJsonAsync<SessionCheckDto>(cancellationToken)
                : null;
            active = result?.Active ?? false;
        }
        catch (Exception ex)
        {
            // SSO 不可用时拒绝 SSO 签发的 token，避免全局登出被绕过。
            logger.LogWarning(ex, "SSO session check failed; rejecting SSO-issued token.");
            active = false;
        }

        cache.Set(key, active, new MemoryCacheEntryOptions
        {
            Size = 1,
            AbsoluteExpirationRelativeToNow = CacheTtl
        });
        return active;
    }

    private sealed record SessionCheckDto(bool Active);
}
