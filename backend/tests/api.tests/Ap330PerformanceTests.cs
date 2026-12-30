using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-330：/api/performance 冷路径消除键查找（RoutePath 持久化计算列 + 覆盖索引 + @Term 分支）。</summary>
public sealed class Ap330PerformanceTests
{
    [Fact]
    public async Task Migrations_AP330_AddsPersistedRoutePathAndCoveringIndexes()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var computed = await context.Database.SqlQueryRaw<int>("""
            SELECT CAST(ISNULL(MAX(CAST([is_computed] AS INT)), 0) AS INT) AS [Value]
            FROM [sys].[columns]
            WHERE [object_id] = OBJECT_ID(N'[system].[ApiLogs]') AND [name] = N'RoutePath'
            """).FirstAsync();
        Assert.Equal(1, computed);

        var covered = await context.Database.SqlQueryRaw<int>("""
            SELECT CAST(COUNT(*) AS INT) AS [Value]
            FROM [sys].[index_columns] ic
            INNER JOIN [sys].[columns] c ON c.[object_id] = ic.[object_id] AND c.[column_id] = ic.[column_id]
            INNER JOIN [sys].[indexes] i ON i.[object_id] = ic.[object_id] AND i.[index_id] = ic.[index_id]
            WHERE ic.[object_id] = OBJECT_ID(N'[system].[ApiLogs]')
              AND c.[name] = N'RoutePath'
              AND i.[name] IN (N'IX_ApiLogs_Perf_RequestedAt_Cover', N'IX_ApiLogs_Perf_DurationDesc_IdDesc')
            """).FirstAsync();
        Assert.Equal(2, covered);
    }

    [Fact]
    public async Task Migrations_AP330_RoutePathEqualsCoalesceOfRouteTemplateAndPath()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-2), "GET", "/api/issues/123", "/api/issues/{issueId:int}", 50, 200),
            Log(now.AddMinutes(-1), "GET", "/api/health", null, 10, 200));
        await context.SaveChangesAsync();

        var rows = await context.Database.SqlQueryRaw<string>("""
            SELECT [RoutePath] AS [Value] FROM [system].[ApiLogs] ORDER BY [Id]
            """).ToListAsync();
        Assert.Equal(["/api/issues/{issueId:int}", "/api/health"], rows);
    }

    [Fact]
    public async Task GetAsync_AP330_NoSearchBranchReturnsSameShapeAsSearchBranch()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-5), "GET", "/api/issues/1", "/api/issues/{issueId:int}", 100, 200),
            Log(now.AddMinutes(-4), "GET", "/api/issues/2", "/api/issues/{issueId:int}", 300, 200),
            Log(now.AddMinutes(-3), "POST", "/api/issues", null, 1200, 500),
            Log(now.AddMinutes(-2), "GET", "/api/health", null, 10, 200));
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        var all = await service.GetAsync("24h", null, "p95", null, 1, 10, CancellationToken.None);
        var filtered = await service.GetAsync("24h", "issues", "p95", null, 1, 10, CancellationToken.None);

        Assert.Equal(4, all.Summary.TotalCalls);
        Assert.Equal(1, all.Summary.FailedCalls);
        Assert.Equal(1200, all.Summary.MaxMs);
        Assert.Equal(3, all.Total);
        Assert.Equal("/api/issues", all.Endpoints[0].Path);
        Assert.Equal(1200, all.Endpoints[0].MaxMs);
        Assert.Equal("/api/issues/{issueId:int}", all.Endpoints[1].Path);
        Assert.Equal(2, all.Endpoints[1].Calls);
        Assert.Equal(1200, all.SlowRequests[0].DurationMs);

        // 带搜索词分支保持原有 LIKE 语义（Path 与 RouteTemplate 都参与匹配）。
        Assert.Equal(3, filtered.Summary.TotalCalls);
        Assert.Equal(2, filtered.Total);
        Assert.Equal(1200, filtered.SlowRequests[0].DurationMs);
    }

    [Fact]
    public async Task GetAsync_AP330_TwoPhaseAggregationKeepsNearestRankPercentiles()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-5), "GET", "/api/x/1", "/api/x/{id:int}", 100, 200),
            Log(now.AddMinutes(-4), "GET", "/api/x/2", "/api/x/{id:int}", 200, 200),
            Log(now.AddMinutes(-3), "GET", "/api/x/3", "/api/x/{id:int}", 300, 500),
            Log(now.AddMinutes(-2), "GET", "/api/x/4", "/api/x/{id:int}", 400, 200));
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        foreach (var search in new string?[] { null, "x" })
        {
            var result = await service.GetAsync("24h", search, "p95", null, 1, 10, CancellationToken.None);
            var endpoint = Assert.Single(result.Endpoints, item => item.Path == "/api/x/{id:int}");
            Assert.Equal(4, endpoint.Calls);
            Assert.Equal(1, endpoint.FailedCalls);
            Assert.Equal(250, endpoint.AverageMs);
            // 最近秩：第 ceil(p*n) 个样本 → N=4 时 P50=第 2 个(200)、P95=第 4 个(400)、P99=第 4 个(400)。
            Assert.Equal(200, endpoint.P50Ms);
            Assert.Equal(400, endpoint.P95Ms);
            Assert.Equal(400, endpoint.P99Ms);
            Assert.Equal(400, endpoint.MaxMs);
        }
    }

    [Fact]
    public async Task SingleFlight_AP330_CoalescesConcurrentCallsAndReleasesKeyAfterwards()
    {
        var flight = new SingleFlight<string, int>();
        var calls = 0;
        var gate = new TaskCompletionSource(TaskCreationOptions.RunContinuationsAsynchronously);

        async Task<int> Factory(CancellationToken token)
        {
            Interlocked.Increment(ref calls);
            await gate.Task.WaitAsync(TimeSpan.FromSeconds(5), token);
            return 42;
        }

        var waiters = Enumerable.Range(0, 8)
            .Select(_ => flight.RunAsync("same-key", Factory, CancellationToken.None))
            .ToArray();
        gate.SetResult();
        var results = await Task.WhenAll(waiters);

        Assert.All(results, value => Assert.Equal(42, value));
        Assert.Equal(1, Volatile.Read(ref calls));

        // 完成后不缓存：再次调用会重新执行（缓存仍由 IAppCache 负责）。
        var again = await flight.RunAsync("same-key", Factory, CancellationToken.None);
        Assert.Equal(42, again);
        Assert.Equal(2, Volatile.Read(ref calls));

        // 不同 key 互不阻塞。
        var other = await flight.RunAsync("other-key", _ => Task.FromResult(7), CancellationToken.None);
        Assert.Equal(7, other);
    }

    private static ApiLog Log(
        DateTimeOffset requestedAt,
        string method,
        string path,
        string? routeTemplate,
        long durationMs,
        int statusCode)
        => new()
        {
            RequestedAtUtc = requestedAt,
            RequestedAtUnixMs = requestedAt.ToUnixTimeMilliseconds(),
            Method = method,
            Path = path,
            RouteTemplate = routeTemplate,
            StatusCode = statusCode,
            DurationMs = durationMs,
            Succeeded = statusCode is >= 200 and < 400
        };
}
