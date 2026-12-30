using System.Collections.Concurrent;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-330（第二轮）：进程内单飞（single-flight）合并——同一个 key 的并发调用只执行一次工厂方法，
/// 其余调用方共享同一个在途任务的结果；仅合并在途请求、不缓存结果（结果缓存仍由 IAppCache 负责）。
/// 用于避免读缓存过期瞬间多客户端并发穿透到慢查询（如 /api/performance 的 2 s+ 存储过程）。
/// </summary>
public sealed class SingleFlight<TKey, TValue> where TKey : notnull
{
    private readonly ConcurrentDictionary<TKey, Lazy<Task<TValue>>> _inflight = new();

    public async Task<TValue> RunAsync(TKey key, Func<CancellationToken, Task<TValue>> factory, CancellationToken cancellationToken)
    {
        var lazy = _inflight.GetOrAdd(
            key,
            k => new Lazy<Task<TValue>>(() => ExecuteAsync(k, factory), LazyThreadSafetyMode.ExecutionAndPublication));
        // 共享任务不跟随首个调用方的取消令牌（避免首个调用方断开导致其他等待方也失败），只取消当前等待。
        return await lazy.Value.WaitAsync(cancellationToken).ConfigureAwait(false);
    }

    private async Task<TValue> ExecuteAsync(TKey key, Func<CancellationToken, Task<TValue>> factory)
    {
        try
        {
            return await factory(CancellationToken.None).ConfigureAwait(false);
        }
        finally
        {
            _inflight.TryRemove(key, out _);
        }
    }
}
