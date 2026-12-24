using JiraLite.Api.Models;
using JiraLite.Api.Services;

namespace JiraLite.Api.Tests;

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

        var result = await service.GetAsync("24h", null, "p95", 1, 10, CancellationToken.None);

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

        var result = await service.GetAsync("1h", "issues", "count", 2, 1, CancellationToken.None);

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

        var result = await service.GetAsync("1h", null, null, 1, 10, CancellationToken.None);

        Assert.Equal(0, result.Summary.TotalCalls);
        Assert.Equal(0, result.Summary.AverageMs);
        Assert.Equal(0, result.Summary.P95Ms);
        Assert.Empty(result.Endpoints);
        Assert.Empty(result.SlowRequests);
        Assert.Equal(1, result.TotalPages);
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
