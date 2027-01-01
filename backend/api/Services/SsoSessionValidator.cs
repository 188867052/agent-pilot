using System.Collections.Concurrent;
using AgentPilot.Api.Infrastructure;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Services;

/// <summary>
/// 校验 SSO 签发的 token 背后的会话是否仍然有效。
/// 会话撤销后所有接入系统的 token 一起失效；本地密码登录的 token 不带 sso_sid，不受影响。
/// <para>
/// AP-202：同一个 sessionHash 的并发请求只会打 SSO 一次（single-flight），其余请求复用同一次结果。
/// 之前缓存 TTL 一到（默认 5 秒），几个并行 agent 的下一批请求会各自同步往返 SSO 一次，
/// 全部挂在网络上——审计里连纯内存的 initialize 都能被拖到 515ms 就是这么来的。
/// 安全语义不变：撤销仍然最迟 <c>SsoSessionCacheSeconds</c> 秒后生效，只是不再重复问。
/// </para>
/// </summary>
public sealed class SsoSessionValidator(
    IHttpClientFactory httpFactory,
    IOptions<SsoOptions> ssoOptions,
    IOptions<AgentPilotOptions> runtimeOptions,
    IMemoryCache cache,
    ILogger<SsoSessionValidator> logger)
{
    private const string CachePrefix = "sso-session:";

    /// <summary>正在进行的会话校验，按缓存键去重；校验结束后立即移除。</summary>
    private readonly ConcurrentDictionary<string, TaskCompletionSource<bool>> _inFlight = new();

    public async Task<bool> IsActiveAsync(string sessionHash, CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(sessionHash))
            return false;

        var key = CachePrefix + sessionHash;
        if (cache.TryGetValue(key, out bool cached))
            return cached;

        // 只有一个请求能真正去问 SSO，其它同会话请求挂在这次校验上等同一个结果。
        var own = new TaskCompletionSource<bool>(TaskCreationOptions.RunContinuationsAsynchronously);
        var leader = _inFlight.GetOrAdd(key, own);
        if (!ReferenceEquals(leader, own))
        {
            // 跟随者可以随自己的请求一起取消；发起者不能借用任何人的取消令牌，
            // 否则某个客户端提前断开会把其他人的校验一起取消掉。
            return await leader.Task.WaitAsync(cancellationToken);
        }

        var active = false;
        try
        {
            active = await CheckAsync(sessionHash);
            return active;
        }
        finally
        {
            // 先落缓存再唤醒跟随者，避免它们醒来后又立刻各自去问一次。
            cache.Set(key, active, new MemoryCacheEntryOptions
            {
                Size = 1,
                AbsoluteExpirationRelativeToNow = TimeSpan.FromSeconds(
                    Math.Max(1, runtimeOptions.Value.SsoSessionCacheSeconds))
            });
            _inFlight.TryRemove(key, out _);
            own.TrySetResult(active);
        }
    }

    private async Task<bool> CheckAsync(string sessionHash)
    {
        try
        {
            var sso = ssoOptions.Value;
            // 共享给同会话的其它请求，因此不绑定发起方的取消令牌；超时由 HttpClient 统一兜底。
            using var client = httpFactory.CreateClient();
            using var response = await client.PostAsJsonAsync(
                $"{sso.ServerUrl.TrimEnd('/')}/api/sso/sessions/check",
                new { clientId = sso.ClientId, clientSecret = sso.ClientSecret, sessionHash },
                CancellationToken.None);
            var result = response.IsSuccessStatusCode
                ? await response.Content.ReadFromJsonAsync<SessionCheckDto>(CancellationToken.None)
                : null;
            return result?.Active ?? false;
        }
        catch (Exception ex)
        {
            // SSO 不可用时拒绝 SSO 签发的 token，避免全局登出被绕过。
            logger.LogWarning(ex, "SSO session check failed; rejecting SSO-issued token.");
            return false;
        }
    }

    private sealed record SessionCheckDto(bool Active);
}
