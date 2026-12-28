using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class ApiLogServiceTests
{
    [Fact]
    public async Task GetAsync_FiltersMethodResultAndSearchAndPaginatesNewestFirst()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-4), "GET", "/api/issues/1", null, 100, 200),
            Log(now.AddMinutes(-3), "POST", "/api/issues", "?expand=comments", 250, 201),
            Log(now.AddMinutes(-2), "GET", "/api/projects", null, 300, 500),
            Log(now.AddDays(-8), "GET", "/api/old", null, 900, 200));
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var all = await service.GetAsync("24h", null, null, null, null, null, 1, 2, CancellationToken.None);
        Assert.Equal(3, all.Total);
        Assert.Equal(2, all.TotalPages);
        Assert.Equal(2, all.Items.Count);
        Assert.Equal("/api/projects", all.Items[0].Path);
        Assert.Equal(216.7, all.Stats.AverageDurationMs, 1);
        Assert.Equal(1, all.Stats.FailedCalls);

        var failed = await service.GetAsync("24h", "GET", "failed", null, null, null, 1, 20, CancellationToken.None);
        Assert.Equal(1, failed.Total);
        Assert.Equal(500, failed.Items[0].StatusCode);

        var searched = await service.GetAsync("24h", "POST", "success", "comments", null, null, 1, 20, CancellationToken.None);
        Assert.Equal(1, searched.Total);
        Assert.Equal("?expand=comments", searched.Items[0].QueryString);
    }

    [Fact]
    public async Task GetAsync_AP170_SortsByEveryColumnAscendingAndDescending()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-3), "POST", "/api/issues", "?z=1", 300, 500),
            Log(now.AddMinutes(-2), "GET", "/api/projects", null, 100, 200),
            Log(now.AddMinutes(-1), "DELETE", "/api/issues/9", "?a=2", 200, 404));
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var byDurationAsc = await service.GetAsync("24h", null, null, null, "duration", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(new long[] { 100, 200, 300 }, byDurationAsc.Items.Select(item => item.DurationMs).ToArray());

        var byDurationDesc = await service.GetAsync("24h", null, null, null, "durationMs", "desc", 1, 20, CancellationToken.None);
        Assert.Equal(new long[] { 300, 200, 100 }, byDurationDesc.Items.Select(item => item.DurationMs).ToArray());

        var byMethodAsc = await service.GetAsync("24h", null, null, null, "method", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(new[] { "DELETE", "GET", "POST" }, byMethodAsc.Items.Select(item => item.Method).ToArray());

        var byPathAsc = await service.GetAsync("24h", null, null, null, "path", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(new[] { "/api/issues", "/api/issues/9", "/api/projects" }, byPathAsc.Items.Select(item => item.Path).ToArray());

        var byStatusDesc = await service.GetAsync("24h", null, null, null, "status", "desc", 1, 20, CancellationToken.None);
        Assert.Equal(new[] { 500, 404, 200 }, byStatusDesc.Items.Select(item => item.StatusCode).ToArray());

        var byQueryDesc = await service.GetAsync("24h", null, null, null, "query", "desc", 1, 20, CancellationToken.None);
        Assert.Equal("?z=1", byQueryDesc.Items[0].QueryString);

        var byTimeAsc = await service.GetAsync("24h", null, null, null, "time", "asc", 1, 20, CancellationToken.None);
        Assert.Equal("/api/issues", byTimeAsc.Items[0].Path);
    }

    [Fact]
    public async Task ClearAsync_AP182_DeletesOnlyOlderThanRangeAndAllClearsEverything()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-30), "GET", "/api/recent", null, 10, 200),
            Log(now.AddHours(-3), "GET", "/api/middle", null, 20, 200),
            Log(now.AddDays(-2), "GET", "/api/old", null, 30, 500),
            Log(now.AddDays(-40), "GET", "/api/ancient", null, 40, 200));
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var byRange = await service.ClearAsync("24h", CancellationToken.None);
        Assert.Equal("24h", byRange.Range);
        Assert.Equal(2, byRange.Deleted);
        Assert.Equal(2, await context.ApiLogs.CountAsync());

        var all = await service.ClearAsync("all", CancellationToken.None);
        Assert.Equal("all", all.Range);
        Assert.Equal(2, all.Deleted);
        Assert.Equal(0, await context.ApiLogs.CountAsync());
    }

    [Fact]
    public async Task ClearAsync_AP198_McpScopeOnlyDeletesMcpLogs()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-30), "GET", "/api/recent", null, 10, 200),
            Log(now.AddDays(-3), "GET", "/api/old", null, 20, 200),
            McpLog(now.AddMinutes(-25), "tools/call", "add_comment", 30, 200),
            McpLog(now.AddMinutes(-20), "tools/list", null, 10, 200),
            McpLog(now.AddDays(-3), "tools/call", "move_issue", 40, 500));
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        // range=24h + mcp=true：只删 24 小时前的 MCP 记录（move_issue 一条），普通日志与非 MCP 记录全部保留。
        var byRange = await service.ClearAsync("24h", CancellationToken.None, "true");
        Assert.Equal("24h", byRange.Range);
        Assert.Equal("mcp", byRange.Scope);
        Assert.Equal(1, byRange.Deleted);
        Assert.Equal(4, await context.ApiLogs.CountAsync());
        Assert.Equal(2, await context.ApiLogs.CountAsync(log => log.McpMethod == null));

        // range=all + mcp=true：清空全部 MCP 记录，普通 API 日志不受影响。
        var allMcp = await service.ClearAsync("all", CancellationToken.None, "mcp");
        Assert.Equal("all", allMcp.Range);
        Assert.Equal("mcp", allMcp.Scope);
        Assert.Equal(2, allMcp.Deleted);
        Assert.Equal(2, await context.ApiLogs.CountAsync());
        Assert.Equal(0, await context.ApiLogs.CountAsync(log => log.McpMethod != null));
    }

    [Fact]
    public async Task GetAsync_AP192_FiltersMcpLogsAndSearchesToolName()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-5), "GET", "/api/issues", null, 100, 200),
            McpLog(now.AddMinutes(-4), "tools/call", "add_comment", 30, 200),
            McpLog(now.AddMinutes(-3), "tools/list", null, 10, 200),
            McpLog(now.AddMinutes(-2), "tools/call", "move_issue", 40, 500));
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var mcpOnly = await service.GetAsync("24h", null, null, null, null, null, 1, 20, CancellationToken.None, "true");
        Assert.Equal(3, mcpOnly.Total);
        Assert.All(mcpOnly.Items, item => Assert.NotNull(item.McpMethod));

        var toolsOnly = await service.GetAsync("24h", null, null, null, null, null, 1, 20, CancellationToken.None, "tools");
        Assert.Equal(2, toolsOnly.Total);

        var searched = await service.GetAsync("24h", null, null, "add_comment", null, null, 1, 20, CancellationToken.None, "true");
        Assert.Equal(1, searched.Total);
        Assert.Equal("add_comment", searched.Items[0].McpTool);
        Assert.Equal("tools/call", searched.Items[0].McpMethod);

        var failedMcp = await service.GetAsync("24h", null, "failed", null, null, null, 1, 20, CancellationToken.None, "true");
        Assert.Equal(1, failedMcp.Total);
        Assert.Equal("move_issue", failedMcp.Items[0].McpTool);

        var byToolAsc = await service.GetAsync("24h", null, null, null, "mcptool", "asc", 1, 20, CancellationToken.None, "true");
        Assert.Equal(new[] { "add_comment", "move_issue" }, byToolAsc.Items
            .Select(item => item.McpTool)
            .Where(tool => tool != null)
            .ToArray());

        var withoutMcpParam = await service.GetAsync("24h", null, null, null, null, null, 1, 20, CancellationToken.None);
        Assert.Equal(4, withoutMcpParam.Total);
    }

    [Fact]
    public async Task GetPayloadAsync_AP272_ReturnsOnlyMcpPayloadOnDemand()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        var mcp = McpLog(now.AddMinutes(-2), "tools/call", "add_comment", 30, 200);
        mcp.RequestBody = "{\"method\":\"tools/call\"}";
        mcp.ResponseBody = "{\"result\":true}";
        var api = Log(now.AddMinutes(-1), "POST", "/api/issues", null, 10, 200);
        context.ApiLogs.AddRange(mcp, api);
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var payload = await service.GetPayloadAsync(mcp.Id, CancellationToken.None);
        Assert.NotNull(payload);
        Assert.Equal(mcp.RequestBody, payload!.RequestBody);
        Assert.Equal(mcp.ResponseBody, payload.ResponseBody);
        Assert.Null(await service.GetPayloadAsync(api.Id, CancellationToken.None));
        Assert.Null(await service.GetPayloadAsync(long.MaxValue, CancellationToken.None));
    }

    [Fact]
    public async Task GetAsync_AP247_ProjectsResponseBytesAndSortsBySize()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        var small = McpLog(now.AddMinutes(-3), "tools/list", null, 10, 200);
        small.ResponseBytes = 512;
        var medium = McpLog(now.AddMinutes(-2), "tools/call", "add_comment", 30, 200);
        medium.ResponseBytes = 2048;
        var large = McpLog(now.AddMinutes(-1), "tools/call", "get_board", 40, 200);
        large.ResponseBytes = 8192;
        context.ApiLogs.AddRange(small, medium, large);
        await context.SaveChangesAsync();
        var service = new ApiLogService(context);

        var bySizeAsc = await service.GetAsync("24h", null, null, null, "responsebytes", "asc", 1, 20, CancellationToken.None, "true");
        Assert.Equal(new long[] { 512, 2048, 8192 }, bySizeAsc.Items.Select(item => item.ResponseBytes).ToArray());

        var bySizeDesc = await service.GetAsync("24h", null, null, null, "size", "desc", 1, 20, CancellationToken.None, "true");
        Assert.Equal(new long[] { 8192, 2048, 512 }, bySizeDesc.Items.Select(item => item.ResponseBytes).ToArray());
        Assert.Equal("get_board", bySizeDesc.Items[0].McpTool);
    }

    private static ApiLog McpLog(
        DateTimeOffset requestedAt,
        string mcpMethod,
        string? mcpTool,
        long durationMs,
        int statusCode)
        => new()
        {
            RequestedAtUtc = requestedAt,
            RequestedAtUnixMs = requestedAt.ToUnixTimeMilliseconds(),
            Method = "POST",
            Path = "/api/mcp",
            RouteTemplate = "api/mcp",
            StatusCode = statusCode,
            DurationMs = durationMs,
            Succeeded = statusCode is >= 200 and < 400,
            McpMethod = mcpMethod,
            McpTool = mcpTool
        };

    private static ApiLog Log(
        DateTimeOffset requestedAt,
        string method,
        string path,
        string? queryString,
        long durationMs,
        int statusCode)
        => new()
        {
            RequestedAtUtc = requestedAt,
            RequestedAtUnixMs = requestedAt.ToUnixTimeMilliseconds(),
            Method = method,
            Path = path,
            QueryString = queryString,
            StatusCode = statusCode,
            DurationMs = durationMs,
            Succeeded = statusCode is >= 200 and < 400
        };
}
