using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

/// <summary>AP-219：Release 日志登记与搜索/排序/分页查询。</summary>
public sealed class ReleaseLogServiceTests
{
    [Fact]
    public async Task AddAndQuery_SearchableSortablePaged()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new ReleaseLogService(context);

        var first = await service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", "20261226T025944Z", 56_436_129,
            new DateTime(2026, 12, 26, 2, 59, 44, DateTimeKind.Utc),
            new DateTime(2026, 12, 26, 3, 3, 0, DateTimeKind.Utc)), adminId, CancellationToken.None);
        await service.AddAsync(new CreateReleaseLogRequest(
            "Quant Hub", "20261226T010000Z", 12_345_678,
            new DateTime(2026, 12, 26, 1, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 26, 1, 2, 0, DateTimeKind.Utc)), adminId, CancellationToken.None);
        await service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", "20261225T120000Z", 99_000_000,
            new DateTime(2026, 12, 25, 12, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 25, 12, 5, 0, DateTimeKind.Utc)), adminId, CancellationToken.None);

        Assert.True(first.Id > 0);
        Assert.Equal(56_436_129, first.PackageSizeBytes);

        var all = await service.QueryAsync(null, null, null, 1, 20, CancellationToken.None);
        Assert.Equal(3, all.Total);
        Assert.Equal("20261226T025944Z", all.Items[0].ReleaseId);

        var filtered = await service.QueryAsync("Quant", null, null, 1, 20, CancellationToken.None);
        Assert.Equal(1, filtered.Total);
        Assert.Equal("Quant Hub", filtered.Items[0].ProjectName);

        var bySize = await service.QueryAsync(null, "packageSize", "asc", 1, 20, CancellationToken.None);
        Assert.Equal("Quant Hub", bySize.Items[0].ProjectName);

        var paged = await service.QueryAsync(null, "startedAt", "desc", 2, 2, CancellationToken.None);
        Assert.Equal(3, paged.Total);
        Assert.Equal(2, paged.TotalPages);
        Assert.Single(paged.Items);
        Assert.Equal("20261225T120000Z", paged.Items[0].ReleaseId);

        // AP-219 返工：按耗时排序（第二条 2 分钟最短，第三条 5 分钟最长）。
        var byDurationAsc = await service.QueryAsync(null, "duration", "asc", 1, 20, CancellationToken.None);
        Assert.Equal("20261226T010000Z", byDurationAsc.Items[0].ReleaseId);
        var byDurationDesc = await service.QueryAsync(null, "duration", "desc", 1, 20, CancellationToken.None);
        Assert.Equal("20261225T120000Z", byDurationDesc.Items[0].ReleaseId);
    }

    [Fact]
    public async Task Add_InvalidRange_ThrowsDomainException()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new ReleaseLogService(context);

        await Assert.ThrowsAsync<DomainException>(() => service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", null, 1,
            new DateTime(2026, 12, 26, 3, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 26, 2, 0, 0, DateTimeKind.Utc)), adminId, CancellationToken.None));
    }
}
