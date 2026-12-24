using System.Net.Http.Json;
using AgentPilot.Api.Infrastructure;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Services;

/// <summary>
/// 校验 SSO 签发的 token 背后的会话是否仍然有效。
/// 会话撤销后所有接入系统的 token 一起失效；本地密码登录的 token 不带 sso_sid，不受影响。
/// </summary>
public sealed class SsoSessionValidator(
    IHttpClientFactory httpFactory,
    IOptions<SsoOptions> ssoOptions,
    IOptions<AgentPilotOptions> runtimeOptions,
    IMemoryCache cache,
    ILogger<SsoSessionValidator> logger)
{
    private const string CachePrefix = "sso-session:";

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
            var sso = ssoOptions.Value;
            using var response = await httpFactory.CreateClient().PostAsJsonAsync(
                $"{sso.ServerUrl.TrimEnd('/')}/api/sso/sessions/check",
                new { clientId = sso.ClientId, clientSecret = sso.ClientSecret, sessionHash },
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
            AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(
                Math.Max(1, runtimeOptions.Value.SsoSessionCacheSeconds))
        });
        return active;
    }

    private sealed record SessionCheckDto(bool Active);
}
