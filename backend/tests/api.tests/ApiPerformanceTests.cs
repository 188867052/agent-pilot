using AgentPilot.Api.Models;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

public sealed class ApiPerformanceTests
{
    [Fact]
    public async Task GetAsync_CalculatesPercentilesGroupsRoutesAndFiltersWindow()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-4), "GET", "/api/issues/1", "/api/issues/{issueId:int}", 100, 200),
            Log(now.AddMinutes(-3), "GET", "/api/issues/2", "/api/issues/{issueId:int}", 300, 200),
            Log(now.AddMinutes(-2), "POST", "/api/issues", null, 1200, 500),
            Log(now.AddMinutes(-1), "GET", "/api/projects", null, 200, 200),
            Log(now.AddDays(-8), "GET", "/api/issues/3", "/api/issues/{issueId:int}", 9000, 200));
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        var result = await service.GetAsync("24h", null, "p95", null, 1, 10, CancellationToken.None);

        Assert.Equal(4, result.Summary.TotalCalls);
        Assert.Equal(1, result.Summary.FailedCalls);
        Assert.Equal(450, result.Summary.AverageMs);
        Assert.Equal(200, result.Summary.P50Ms);
        Assert.Equal(1200, result.Summary.P95Ms);
        Assert.Equal(1200, result.Summary.P99Ms);
        Assert.Equal(1200, result.Summary.MaxMs);
        Assert.Equal(1, result.Summary.SlowCalls);
        Assert.Equal(3, result.Total);
        Assert.Equal("POST", result.Endpoints[0].Method);
        Assert.Equal("/api/issues", result.Endpoints[0].Path);
        Assert.Equal("/api/issues/{issueId:int}", result.Endpoints[1].Path);
        Assert.Equal(2, result.Endpoints[1].Calls);
        Assert.Equal(200, result.Endpoints[1].AverageMs);
        Assert.Equal(1200, result.SlowRequests[0].DurationMs);
        Assert.All(result.Endpoints, item => Assert.NotEqual(9000, item.MaxMs));
    }

    [Fact]
    public async Task GetAsync_AppliesSearchSortingAndPaging()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-3), "GET", "/api/issues/1", "/api/issues/{issueId:int}", 50, 200),
            Log(now.AddMinutes(-2), "GET", "/api/issues/2", "/api/issues/{issueId:int}", 150, 200),
            Log(now.AddMinutes(-1), "POST", "/api/issues", null, 400, 201),
            Log(now.AddMinutes(-1), "GET", "/api/projects", null, 20, 200));
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        var result = await service.GetAsync("1h", "issues", "count", null, 2, 1, CancellationToken.None);

        Assert.Equal(3, result.Summary.TotalCalls);
        Assert.Equal(2, result.Total);
        Assert.Equal(2, result.TotalPages);
        Assert.Equal(2, result.Page);
        var endpoint = Assert.Single(result.Endpoints);
        Assert.Equal("/api/issues", endpoint.Path);
        Assert.Equal(400, endpoint.AverageMs);
        Assert.All(result.SlowRequests, item => Assert.Contains("issues", item.Path));
    }

    [Fact]
    public async Task GetAsync_ReturnsZeroedSummaryWhenWindowHasNoSamples()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new ApiPerformanceService(context);

        var result = await service.GetAsync("1h", null, null, null, 1, 10, CancellationToken.None);

        Assert.Equal(0, result.Summary.TotalCalls);
        Assert.Equal(0, result.Summary.AverageMs);
        Assert.Equal(0, result.Summary.P95Ms);
        Assert.Empty(result.Endpoints);
        Assert.Empty(result.SlowRequests);
        Assert.Equal(1, result.TotalPages);
    }

    [Fact]
    public async Task GetAsync_AP169_SortsByEveryColumnAscendingAndDescending()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-4), "POST", "/api/issues", null, 900, 500),
            Log(now.AddMinutes(-3), "GET", "/api/projects", null, 100, 200),
            Log(now.AddMinutes(-2), "GET", "/api/issues/1", "/api/issues/{issueId:int}", 500, 200),
            Log(now.AddMinutes(-1), "GET", "/api/issues/2", "/api/issues/{issueId:int}", 300, 200));
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        var byPathAsc = await service.GetAsync("24h", null, "path", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(new[] { "/api/issues", "/api/issues/{issueId:int}", "/api/projects" }, byPathAsc.Endpoints.Select(item => item.Path).ToArray());

        var byMethodDesc = await service.GetAsync("24h", null, "method", "desc", 1, 20, CancellationToken.None);
        Assert.Equal("POST", byMethodDesc.Endpoints[0].Method);

        var byCallsAsc = await service.GetAsync("24h", null, "calls", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(1, byCallsAsc.Endpoints[0].Calls);

        var byFailedDesc = await service.GetAsync("24h", null, "failed", "desc", 1, 20, CancellationToken.None);
        Assert.Equal(1, byFailedDesc.Endpoints[0].FailedCalls);
        Assert.Equal("POST", byFailedDesc.Endpoints[0].Method);

        var byAvgDesc = await service.GetAsync("24h", null, "avg", "desc", 1, 20, CancellationToken.None);
        Assert.Equal("POST", byAvgDesc.Endpoints[0].Method);

        var byP50Asc = await service.GetAsync("24h", null, "p50", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(100, byP50Asc.Endpoints[0].P50Ms);

        var byP95Desc = await service.GetAsync("24h", null, "p95", "desc", 1, 20, CancellationToken.None);
        Assert.Equal(900, byP95Desc.Endpoints[0].P95Ms);

        var byP99Desc = await service.GetAsync("24h", null, "p99", "desc", 1, 20, CancellationToken.None);
        Assert.Equal(900, byP99Desc.Endpoints[0].P99Ms);

        var byMaxDesc = await service.GetAsync("24h", null, "max", "desc", 1, 20, CancellationToken.None);
        Assert.Equal(900, byMaxDesc.Endpoints[0].MaxMs);

        var byLastSeenAsc = await service.GetAsync("24h", null, "lastseen", "asc", 1, 20, CancellationToken.None);
        Assert.Equal("POST", byLastSeenAsc.Endpoints[0].Method);
    }

    [Fact]
    public async Task GetAsync_AP301_MapsSlowRequestResultSetByColumnName()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        var slowAt = new DateTimeOffset(now.Year, now.Month, now.Day, now.Hour, now.Minute, now.Second, TimeSpan.Zero).AddSeconds(-30);
        // AP-301 返工：结果集 4 由 Dapper 按列名映射到行模型，这里锁定 6 列（含可空 QueryString 与时间/状态码）的映射结果。
        context.ApiLogs.AddRange(
            new ApiLog
            {
                RequestedAtUtc = slowAt,
                RequestedAtUnixMs = slowAt.ToUnixTimeMilliseconds(),
                Method = "GET",
                Path = "/api/issues/42",
                RouteTemplate = "/api/issues/{issueId:int}",
                QueryString = "?verbose=1",
                StatusCode = 503,
                DurationMs = 2500,
                Succeeded = false,
            },
            Log(slowAt.AddSeconds(1), "POST", "/api/issues", null, 1500, 201),
            Log(now.AddMinutes(-1), "GET", "/api/projects", null, 30, 200));
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        var result = await service.GetAsync("24h", "issues", null, null, 1, 10, CancellationToken.None);

        Assert.Equal(2, result.SlowRequests.Count);
        var first = result.SlowRequests[0];
        Assert.Equal(slowAt, first.RequestedAtUtc);
        Assert.Equal("GET", first.Method);
        Assert.Equal("/api/issues/{issueId:int}", first.Path);
        Assert.Equal("?verbose=1", first.QueryString);
        Assert.Equal(2500, first.DurationMs);
        Assert.Equal(503, first.StatusCode);
        var second = result.SlowRequests[1];
        Assert.Equal("POST", second.Method);
        Assert.Equal("/api/issues", second.Path);
        Assert.Null(second.QueryString);
        Assert.Equal(201, second.StatusCode);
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
