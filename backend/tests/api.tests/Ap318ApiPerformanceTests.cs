using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-318：API 性能优化（覆盖索引 / 慢请求 Top10 / TRUNCATE 清理 / callsToday 口径）回归测试。</summary>
public sealed class Ap318ApiPerformanceTests
{
    [Fact]
    public async Task Migrations_AP318_CreatesPerformanceCoveringIndexes()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var count = await context.Database.SqlQueryRaw<int>("""
            SELECT COUNT(*) AS [Value] FROM [sys].[indexes]
            WHERE [object_id] = OBJECT_ID(N'[system].[ApiLogs]')
              AND [name] IN (N'IX_ApiLogs_Perf_RequestedAt_Cover', N'IX_ApiLogs_Perf_DurationDesc_IdDesc')
            """).FirstAsync();

        Assert.Equal(2, count);
    }

    [Fact]
    public async Task ClearAsync_AP318_AllTruncatesPayloadsAndLogsAndReturnsDeletedCount()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        var api = Log(now.AddMinutes(-5), "GET", "/api/projects", 10, 200);
        var mcp = Log(now.AddMinutes(-4), "POST", "/api/mcp", 20, 200);
        mcp.McpMethod = "tools/call";
        mcp.McpTool = "get_board";
        context.ApiLogs.AddRange(api, mcp);
        await context.SaveChangesAsync();
        context.ApiLogPayloads.AddRange(
            new ApiLogPayload { ApiLogId = api.Id, RequestBody = "{}", ResponseBody = "{}" },
            new ApiLogPayload { ApiLogId = mcp.Id, RequestBody = "{}", ResponseBody = "{}" });
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var result = await service.ClearAsync("all", CancellationToken.None);

        Assert.Equal("all", result.Range);
        Assert.Equal("api", result.Scope);
        Assert.Equal(2, result.Deleted);
        Assert.Equal(0, await context.ApiLogs.CountAsync());
        Assert.Equal(0, await context.ApiLogPayloads.CountAsync());
    }

    [Fact]
    public async Task GetAsync_AP318_OneHourWindowStillCountsFullDayCallsToday()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        var todayStart = new DateTimeOffset(now.Year, now.Month, now.Day, 0, 0, 0, TimeSpan.Zero);
        if (now - todayStart <= TimeSpan.FromHours(1)) return;

        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-5), "GET", "/api/recent", 10, 200),
            Log(todayStart.AddMinutes(1), "GET", "/api/earlier-today", 20, 200),
            Log(now.AddDays(-2), "GET", "/api/old", 30, 200));
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var result = await service.GetAsync("1h", null, null, null, null, null, 1, 20, CancellationToken.None);

        Assert.Equal(1, result.Total);
        Assert.Equal(2, result.Stats.CallsToday);
    }

    [Fact]
    public async Task GetAsync_AP318_SlowTop10UsesDurationOrderAndKeepsAllResultSetsConsistent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-6), "GET", "/api/a", 100, 200),
            Log(now.AddMinutes(-5), "GET", "/api/b", 2500, 200),
            Log(now.AddMinutes(-4), "POST", "/api/c", 1500, 500),
            Log(now.AddMinutes(-3), "GET", "/api/d", 3500, 200),
            Log(now.AddDays(-8), "GET", "/api/ancient", 99999, 200));
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        var result = await service.GetAsync("24h", null, "p95", null, 1, 20, CancellationToken.None);

        Assert.Equal(4, result.Summary.TotalCalls);
        Assert.Equal(3500, result.Summary.MaxMs);
        Assert.Equal(new long[] { 3500, 2500, 1500, 100 }, result.SlowRequests.Select(item => item.DurationMs).ToArray());
        Assert.Equal(4, result.Total);
    }

    private static ApiLog Log(
        DateTimeOffset requestedAt,
        string method,
        string path,
        long durationMs,
        int statusCode)
        => new()
        {
            RequestedAtUtc = requestedAt,
            RequestedAtUnixMs = requestedAt.ToUnixTimeMilliseconds(),
            Method = method,
            Path = path,
            StatusCode = statusCode,
            DurationMs = durationMs,
            Succeeded = statusCode is >= 200 and < 400
        };
}
