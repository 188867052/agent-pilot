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
