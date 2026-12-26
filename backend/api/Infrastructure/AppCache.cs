using System.Collections.Concurrent;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.Extensions.Options;
using StackExchange.Redis;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-224：Redis 读缓存配置。ConnectionString 为空时自动退化为进程内内存缓存（本地开发/测试可用），
/// 配置了 Redis 但连接异常时跳过缓存直查数据库，保证业务可用性不受缓存影响。
/// </summary>
public sealed class CacheOptions
{
    public const string SectionName = "Redis";

    public bool Enabled { get; set; } = true;

    /// <summary>StackExchange.Redis 连接串，如 127.0.0.1:6379,password=***,abortConnect=false。</summary>
    public string ConnectionString { get; set; } = string.Empty;

    public string KeyPrefix { get; set; } = "agent-pilot:";

    public int DefaultTtlSeconds { get; set; } = 10;

    /// <summary>TTL 抖动比例（0.1 表示 ±10%），避免缓存同时过期造成雪崩。</summary>
    public double TtlJitterRatio { get; set; } = 0.1;
}

/// <summary>缓存作用域：按版本号整组失效，写操作只递增版本号，不必枚举删除缓存键。</summary>
public static class CacheScopes
{
    /// <summary>跨项目汇总数据（项目列表等）。</summary>
    public const string Projects = "projects";

    /// <summary>系统变量表。</summary>
    public const string SystemVariables = "sysvars";

    /// <summary>AP-224 返工：跨项目日志表（Release 发布日志、Agent 处理日志）。</summary>
    public const string Logs = "logs";

    /// <summary>单项目作用域：看板 / 列表 / 迭代 / 仪表盘 / 项目详情等。</summary>
    public static string Project(string projectKey) => "proj:" + (projectKey ?? string.Empty).Trim().ToUpperInvariant();
}

public interface IAppCache
{
    /// <summary>是否使用分布式 Redis（false 表示进程内内存缓存）。</summary>
    bool IsDistributed { get; }

    /// <summary>
    /// 读取缓存；未命中时执行 factory 并写入。缓存读写失败不抛异常（降级直查）。
    /// 作用域版本号变化后旧键自然失效。
    /// </summary>
    Task<T> GetOrCreateAsync<T>(
        string scope,
        string key,
        TimeSpan ttl,
        Func<CancellationToken, Task<T>> factory,
        CancellationToken cancellationToken = default) where T : class;

    /// <summary>递增一个或多个作用域的版本号，使其下全部缓存失效。</summary>
    Task BumpScopesAsync(IEnumerable<string> scopes);

    /// <summary>当前缓存版本号（供诊断/测试）。</summary>
    Task<string> GetVersionAsync(string scope);
}

/// <summary>
/// AP-224：基于 Redis 的读缓存（StackExchange.Redis）。键结构：
///   {prefix}ver:{scope}               -> 版本号（INCR 递增即整组失效）
///   {prefix}data:{scope}:{ver}:{key}  -> JSON 值（带 TTL 与 ±10% 抖动）
/// 未配置 Redis 时使用同样键结构的内存字典，接口行为一致。
/// </summary>
public sealed class RedisAppCache : IAppCache, IDisposable
{
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Converters = { new JsonStringEnumConverter() }
    };

    private readonly CacheOptions _options;
    private readonly ILogger<RedisAppCache> _logger;
    private readonly string _prefix;
    private readonly bool _distributedConfigured;
    private readonly object _connectLock = new();
    private ConnectionMultiplexer? _redis;
    private DateTimeOffset _nextConnectAttemptUtc = DateTimeOffset.MinValue;
    private DateTimeOffset _nextLogUtc = DateTimeOffset.MinValue;

    private readonly ConcurrentDictionary<string, MemoryEntry> _memory = new();
    private readonly ConcurrentDictionary<string, long> _memoryVersions = new();
    private const int MemoryEntryLimit = 2000;

    private sealed record MemoryEntry(string Payload, DateTimeOffset ExpiresAtUtc);

    public RedisAppCache(CacheOptions options, ILogger<RedisAppCache> logger)
    {
        _options = options;
        _logger = logger;
        _prefix = string.IsNullOrWhiteSpace(_options.KeyPrefix) ? "agent-pilot:" : _options.KeyPrefix;
        _distributedConfigured = _options.Enabled && !string.IsNullOrWhiteSpace(_options.ConnectionString);
    }

    public bool IsDistributed => _distributedConfigured;

    public async Task<T> GetOrCreateAsync<T>(
        string scope,
        string key,
        TimeSpan ttl,
        Func<CancellationToken, Task<T>> factory,
        CancellationToken cancellationToken = default) where T : class
    {
        if (!_options.Enabled) return await factory(cancellationToken);

        var db = _distributedConfigured ? TryGetDatabase() : null;
        if (_distributedConfigured && db is null) return await factory(cancellationToken);

        string? cacheKey = null;
        try
        {
            var version = db is not null
                ? (string?)await db.StringGetAsync(VersionKey(scope)) ?? "0"
                : GetMemoryVersion(scope);
            cacheKey = $"{_prefix}data:{scope}:{version}:{key}";
            string? cached = db is not null
                ? (string?)await db.StringGetAsync(cacheKey)
                : TryGetMemory(cacheKey);
            if (cached is { Length: > 0 })
            {
                var hit = JsonSerializer.Deserialize<T>(cached, JsonOptions);
                if (hit is not null) return hit;
            }
        }
        catch (Exception ex)
        {
            LogFailure(ex);
            return await factory(cancellationToken);
        }

        var fresh = await factory(cancellationToken);
        if (fresh is null) return null!;

        try
        {
            var payload = JsonSerializer.Serialize(fresh, JsonOptions);
            var effectiveTtl = Jitter(ttl);
            if (db is not null)
                await db.StringSetAsync(cacheKey!, payload, effectiveTtl);
            else
                SetMemory(cacheKey!, payload, effectiveTtl);
        }
        catch (Exception ex)
        {
            LogFailure(ex);
        }
        return fresh;
    }

    public async Task BumpScopesAsync(IEnumerable<string> scopes)
    {
        if (!_options.Enabled) return;
        var distinct = scopes.Where(s => !string.IsNullOrWhiteSpace(s)).Distinct(StringComparer.Ordinal).ToList();
        if (distinct.Count == 0) return;

        var db = _distributedConfigured ? TryGetDatabase() : null;
        if (_distributedConfigured && db is null) return;

        foreach (var scope in distinct)
        {
            try
            {
                if (db is not null) await db.StringIncrementAsync(VersionKey(scope));
                else _memoryVersions.AddOrUpdate(scope, 1, (_, current) => current + 1);
            }
            catch (Exception ex)
            {
                LogFailure(ex);
                return;
            }
        }
    }

    public async Task<string> GetVersionAsync(string scope)
    {
        if (!_options.Enabled) return "0";
        if (!_distributedConfigured) return GetMemoryVersion(scope);
        var db = TryGetDatabase();
        if (db is null) return "0";
        try
        {
            return (string?)await db.StringGetAsync(VersionKey(scope)) ?? "0";
        }
        catch (Exception ex)
        {
            LogFailure(ex);
            return "0";
        }
    }

    private string VersionKey(string scope) => $"{_prefix}ver:{scope}";

    private TimeSpan Jitter(TimeSpan ttl)
    {
        var ratio = Math.Clamp(_options.TtlJitterRatio, 0, 0.5);
        if (ratio <= 0) return ttl;
        var factor = 1 + (Random.Shared.NextDouble() * 2 - 1) * ratio;
        var ms = Math.Max(500, ttl.TotalMilliseconds * factor);
        return TimeSpan.FromMilliseconds(ms);
    }

    private string GetMemoryVersion(string scope)
        => _memoryVersions.TryGetValue(scope, out var version) ? version.ToString() : "0";

    private string? TryGetMemory(string cacheKey)
    {
        if (!_memory.TryGetValue(cacheKey, out var entry)) return null;
        if (entry.ExpiresAtUtc <= DateTimeOffset.UtcNow)
        {
            _memory.TryRemove(cacheKey, out _);
            return null;
        }
        return entry.Payload;
    }

    private void SetMemory(string cacheKey, string payload, TimeSpan ttl)
    {
        if (_memory.Count >= MemoryEntryLimit) PruneMemory();
        _memory[cacheKey] = new MemoryEntry(payload, DateTimeOffset.UtcNow.Add(ttl));
    }

    private void PruneMemory()
    {
        var now = DateTimeOffset.UtcNow;
        foreach (var pair in _memory)
        {
            if (pair.Value.ExpiresAtUtc <= now) _memory.TryRemove(pair.Key, out _);
        }
        // 仍然超限时粗略清理最旧的一半，防止内存无界增长。
        if (_memory.Count < MemoryEntryLimit) return;
        foreach (var pair in _memory.OrderBy(item => item.Value.ExpiresAtUtc).Take(_memory.Count / 2))
            _memory.TryRemove(pair.Key, out _);
    }

    private IDatabase? TryGetDatabase()
    {
        var redis = _redis;
        if (redis is { IsConnected: true }) return redis.GetDatabase();

        lock (_connectLock)
        {
            if (_redis is { IsConnected: true }) return _redis.GetDatabase();
            if (DateTimeOffset.UtcNow < _nextConnectAttemptUtc) return null;
            _nextConnectAttemptUtc = DateTimeOffset.UtcNow.AddSeconds(15);
            try
            {
                var config = ConfigurationOptions.Parse(_options.ConnectionString);
                config.AbortOnConnectFail = false;
                config.ConnectTimeout = 1000;
                config.SyncTimeout = 1000;
                config.AsyncTimeout = 1000;
                config.ConnectRetry = 1;
                _redis?.Dispose();
                _redis = ConnectionMultiplexer.Connect(config);
                _logger.LogInformation("[cache] Redis 已连接 {Endpoints}", string.Join(",", _redis.GetEndPoints()));
                return _redis.GetDatabase();
            }
            catch (Exception ex)
            {
                LogFailure(ex);
                return null;
            }
        }
    }

    private void LogFailure(Exception ex)
    {
        var now = DateTimeOffset.UtcNow;
        if (now < _nextLogUtc) return;
        _nextLogUtc = now.AddSeconds(30);
        _logger.LogWarning(ex, "[cache] Redis 不可用，已降级直查数据库");
    }

    public void Dispose() => _redis?.Dispose();
}
