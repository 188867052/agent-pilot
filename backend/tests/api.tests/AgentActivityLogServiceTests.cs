using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

/// <summary>AP-220：Agent 处理日志登记与搜索/排序/分页查询。</summary>
public sealed class AgentActivityLogServiceTests
{
    [Fact]
    public async Task AddAndQuery_SearchableSortablePaged()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentActivityLogService(context);

        var first = await service.AddAsync(new CreateAgentActivityLogRequest(
            "Agent Pilot", "Work Buddy", "AP-220",
            new DateTime(2026, 12, 26, 3, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 26, 3, 10, 0, DateTimeKind.Utc),
            "Agent 处理日志模块"), adminId, CancellationToken.None);
        await service.AddAsync(new CreateAgentActivityLogRequest(
            "Agent Pilot", "千问Go-3号", "AP-219",
            new DateTime(2026, 12, 26, 1, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 26, 1, 10, 0, DateTimeKind.Utc),
            "Release 日志模块"), adminId, CancellationToken.None);
        await service.AddAsync(new CreateAgentActivityLogRequest(
            "Quant Hub", "Work Buddy", "QH-1",
            new DateTime(2026, 12, 25, 12, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 25, 12, 5, 0, DateTimeKind.Utc),
            null), adminId, CancellationToken.None);

        Assert.True(first.Id > 0);
        Assert.Equal("Work Buddy", first.AgentName);

        var all = await service.QueryAsync(null, null, null, 1, 20, CancellationToken.None);
        Assert.Equal(3, all.Total);

        var byAgent = await service.QueryAsync("千问", null, null, 1, 20, CancellationToken.None);
        Assert.Equal(1, byAgent.Total);
        Assert.Equal("AP-219", byAgent.Items[0].IssueKey);

        var bySummary = await service.QueryAsync("Release 日志", null, null, 1, 20, CancellationToken.None);
        Assert.Equal(1, bySummary.Total);

        var sorted = await service.QueryAsync(null, "agentName", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(3, sorted.Total);

        var paged = await service.QueryAsync(null, "processedAt", "desc", 2, 2, CancellationToken.None);
        Assert.Equal(3, paged.Total);
        Assert.Equal(2, paged.TotalPages);
        Assert.Single(paged.Items);
    }

    [Fact]
    public async Task Add_InvalidRangeOrEmptyAgent_ThrowsDomainException()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentActivityLogService(context);

        await Assert.ThrowsAsync<DomainException>(() => service.AddAsync(new CreateAgentActivityLogRequest(
            "Agent Pilot", "Work Buddy", null,
            new DateTime(2026, 12, 26, 3, 10, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 26, 3, 0, 0, DateTimeKind.Utc), null), adminId, CancellationToken.None));
        await Assert.ThrowsAsync<DomainException>(() => service.AddAsync(new CreateAgentActivityLogRequest(
            "Agent Pilot", " ", null,
            new DateTime(2026, 12, 26, 3, 0, 0, DateTimeKind.Utc),
            new DateTime(2026, 12, 26, 3, 10, 0, DateTimeKind.Utc), null), adminId, CancellationToken.None));
    }
}
