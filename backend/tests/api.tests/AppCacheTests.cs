using AgentPilot.Api.Infrastructure;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

/// <summary>AP-224：缓存作用域版本号失效、命中/未命中与降级行为。</summary>
public sealed class AppCacheTests
{
    private static RedisAppCache CreateMemoryCache(string connectionString = "")
        => new(new CacheOptions { Enabled = true, ConnectionString = connectionString },
            NullLogger<RedisAppCache>.Instance);

    [Fact]
    public async Task GetOrCreate_HitsCache_UntilScopeBumped()
    {
        var cache = CreateMemoryCache();
        var calls = 0;
        Task<string> Factory(CancellationToken _)
        {
            calls += 1;
            return Task.FromResult($"v{calls}");
        }

        var first = await cache.GetOrCreateAsync("proj:AP", "board:1", TimeSpan.FromSeconds(30), Factory);
        var second = await cache.GetOrCreateAsync("proj:AP", "board:1", TimeSpan.FromSeconds(30), Factory);
        Assert.Equal("v1", first);
        Assert.Equal("v1", second);
        Assert.Equal(1, calls);

        await cache.BumpScopesAsync(["proj:AP"]);
        var third = await cache.GetOrCreateAsync("proj:AP", "board:1", TimeSpan.FromSeconds(30), Factory);
        Assert.Equal("v2", third);
        Assert.Equal(2, calls);

        // 其它作用域不受影响
        var other = await cache.GetOrCreateAsync("proj:OPS", "board:1", TimeSpan.FromSeconds(30), Factory);
        var otherAgain = await cache.GetOrCreateAsync("proj:OPS", "board:1", TimeSpan.FromSeconds(30), Factory);
        Assert.Equal("v3", other);
        Assert.Equal("v3", otherAgain);
        Assert.Equal(3, calls);
    }

    [Fact]
    public async Task GetOrCreate_UsesVersionInScopeLookup()
    {
        var cache = CreateMemoryCache();
        Assert.Equal("0", await cache.GetVersionAsync("sysvars"));
        await cache.BumpScopesAsync(["sysvars", "sysvars"]);
        Assert.Equal("1", await cache.GetVersionAsync("sysvars"));
    }

    [Fact]
    public async Task GetOrCreate_SkipsCachingNull()
    {
        var cache = CreateMemoryCache();
        var calls = 0;
        Task<string> Factory(CancellationToken _)
        {
            calls += 1;
            return Task.FromResult<string>(null!);
        }
        Assert.Null(await cache.GetOrCreateAsync("sysvars", "all", TimeSpan.FromSeconds(30), Factory));
        Assert.Null(await cache.GetOrCreateAsync("sysvars", "all", TimeSpan.FromSeconds(30), Factory));
        Assert.Equal(2, calls);
    }

    [Fact]
    public async Task DisabledCache_CallsFactoryEveryTime()
    {
        var cache = new RedisAppCache(new CacheOptions { Enabled = false },
            NullLogger<RedisAppCache>.Instance);
        var calls = 0;
        Task<string> Factory(CancellationToken _)
        {
            calls += 1;
            return Task.FromResult($"v{calls}");
        }
        await cache.GetOrCreateAsync("projects", "list:1", TimeSpan.FromSeconds(30), Factory);
        await cache.GetOrCreateAsync("projects", "list:1", TimeSpan.FromSeconds(30), Factory);
        Assert.Equal(2, calls);
        await cache.BumpScopesAsync(["projects"]);
        Assert.Equal("0", await cache.GetVersionAsync("projects"));
    }
}
