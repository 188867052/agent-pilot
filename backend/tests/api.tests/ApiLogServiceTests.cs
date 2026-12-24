using JiraLite.Api.Models;
using JiraLite.Api.Services;

namespace JiraLite.Api.Tests;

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

        var all = await service.GetAsync("24h", null, null, null, 1, 2, CancellationToken.None);
        Assert.Equal(3, all.Total);
        Assert.Equal(2, all.TotalPages);
        Assert.Equal(2, all.Items.Count);
        Assert.Equal("/api/projects", all.Items[0].Path);
        Assert.Equal(216.7, all.Stats.AverageDurationMs, 1);
        Assert.Equal(1, all.Stats.FailedCalls);

        var failed = await service.GetAsync("24h", "GET", "failed", null, 1, 20, CancellationToken.None);
        Assert.Equal(1, failed.Total);
        Assert.Equal(500, failed.Items[0].StatusCode);

        var searched = await service.GetAsync("24h", "POST", "success", "comments", 1, 20, CancellationToken.None);
        Assert.Equal(1, searched.Total);
        Assert.Equal("?expand=comments", searched.Items[0].QueryString);
    }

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
