using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class SystemVariableServiceTests
{
    [Fact]
    public async Task Defaults_AreSeededInSingleKeyValueTable()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new SystemVariableService(context);

        var all = await service.GetAllAsync();

        Assert.Contains(all, row => row.Key == SystemVariableService.StatsRefreshSecondsKey && row.Value == "3");
        Assert.Contains(all, row => row.Key == SystemVariableService.RecentMaxItemsKey && row.Value == "5");
        // 单表存储：两个变量都是 SystemVariables 表的行，而不是各自一张表。
        var entityType = context.Model.FindEntityType(typeof(AgentPilot.Api.Models.SystemVariable));
        Assert.NotNull(entityType);
        Assert.Equal("SystemVariables", entityType!.GetTableName());
    }

    [Fact]
    public async Task Set_UpdatesExistingRow_AndInsertsNewKey()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new SystemVariableService(context);

        var updated = await service.SetAsync(SystemVariableService.StatsRefreshSecondsKey, "10");
        Assert.Equal("10", updated.Value);
        var inserted = await service.SetAsync("feature.someFlag", "on");
        Assert.Equal("on", inserted.Value);

        await using var verifyContext = database.CreateContext();
        var verify = new SystemVariableService(verifyContext);
        var all = await verify.GetAllAsync();
        Assert.Equal("10", Assert.Single(all, row => row.Key == SystemVariableService.StatsRefreshSecondsKey).Value);
        Assert.Equal("on", Assert.Single(all, row => row.Key == "feature.someFlag").Value);
        // AP-304：种子新增 staleIssue.heartbeatGraceMinutes 默认 10（三项种子 + 本次新增 1 项 = 4）。
        Assert.Equal("10", Assert.Single(all, row => row.Key == "staleIssue.heartbeatGraceMinutes").Value);
        Assert.Equal(4, all.Count);
    }

    [Theory]
    [InlineData("")]
    [InlineData("Bad Key")]
    [InlineData("1abc")]
    [InlineData("UPPER.CASE")]
    public async Task Set_RejectsInvalidKey(string key)
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new SystemVariableService(context);

        await Assert.ThrowsAsync<DomainException>(() => service.SetAsync(key, "1"));
    }

    [Fact]
    public async Task Set_RejectsTooLongValue()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new SystemVariableService(context);

        await Assert.ThrowsAsync<DomainException>(() => service.SetAsync("stats.refreshSeconds", new string('9', 501)));
    }
}
