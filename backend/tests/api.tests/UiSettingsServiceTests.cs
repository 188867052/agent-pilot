using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-253：界面展示配置落库（全局共享 / 个人隔离 / 校验）。</summary>
public sealed class UiSettingsServiceTests
{
    [Fact]
    public async Task GlobalSettings_AreSharedAcrossUsers_AndUserSettingsAreIsolated()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new UiSettingsService(context);

        await service.SetAsync(UiSettingsService.StatusConfigKey, "{\"labels\":{\"Todo\":\"待处理\"}}", 1, "a@test");
        await service.SetAsync(UiSettingsService.TableColumnsKey, "{\"order\":[\"key\"],\"visible\":[\"key\"]}", 1, "a@test");

        await using var otherContext = database.CreateContext();
        var other = new UiSettingsService(otherContext);

        // 另一个用户也能看到全局状态配置，但看不到用户 1 的列配置。
        var forUser2 = await other.GetAllAsync(2);
        Assert.Equal("{\"labels\":{\"Todo\":\"待处理\"}}", forUser2[UiSettingsService.StatusConfigKey]);
        Assert.False(forUser2.ContainsKey(UiSettingsService.TableColumnsKey));

        // 用户 2 自己的列配置与用户 1 互不影响。
        await other.SetAsync(UiSettingsService.TableColumnsKey, "{\"order\":[\"title\"],\"visible\":[\"title\"]}", 2, "b@test");
        var againUser1 = await new UiSettingsService(database.CreateContext()).GetAllAsync(1);
        Assert.Equal("{\"order\":[\"key\"],\"visible\":[\"key\"]}", againUser1[UiSettingsService.TableColumnsKey]);
    }

    [Fact]
    public async Task BoardColumns_IsGlobalSharedAndSavedToDatabase()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new UiSettingsService(context);

        await service.SetAsync(UiSettingsService.BoardColumnsKey, "{\"hidden\":[\"Closed\"]}", 1, "a@test");

        await using var otherContext = database.CreateContext();
        var forUser2 = await new UiSettingsService(otherContext).GetAllAsync(2);
        Assert.Equal("{\"hidden\":[\"Closed\"]}", forUser2[UiSettingsService.BoardColumnsKey]);
        var rows = await otherContext.UiSettings.AsNoTracking().Where(row => row.Key == UiSettingsService.BoardColumnsKey).ToListAsync();
        var row = Assert.Single(rows);
        Assert.Equal("global", row.ScopeKey);
    }

    [Fact]
    public async Task BoardColumnPagination_IsGlobalSharedAndSavedToDatabase()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new UiSettingsService(context);

        await service.SetAsync(UiSettingsService.BoardColumnPaginationKey, "{\"pageSize\":5}", 1, "a@test");

        await using var otherContext = database.CreateContext();
        var forUser2 = await new UiSettingsService(otherContext).GetAllAsync(2);
        Assert.Equal("{\"pageSize\":5}", forUser2[UiSettingsService.BoardColumnPaginationKey]);
        var row = Assert.Single(await otherContext.UiSettings.AsNoTracking()
            .Where(row => row.Key == UiSettingsService.BoardColumnPaginationKey).ToListAsync());
        Assert.Equal("global", row.ScopeKey);
    }

    [Fact]
    public async Task Set_UpdatesExistingRow_InsteadOfDuplicating()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new UiSettingsService(context);

        await service.SetAsync(UiSettingsService.NavVisibilityKey, "{\"global:issues\":false}", 1, "a@test");
        await service.SetAsync(UiSettingsService.NavVisibilityKey, "{\"global:issues\":true}", 1, "a@test");

        await using var verifyContext = database.CreateContext();
        var rows = await verifyContext.UiSettings.AsNoTracking().Where(row => row.Key == UiSettingsService.NavVisibilityKey).ToListAsync();
        var row = Assert.Single(rows);
        Assert.Equal("{\"global:issues\":true}", row.Value);
        Assert.Equal("global", row.ScopeKey);
    }

    [Fact]
    public async Task SettingsPagination_IsUserScopedAndSavedToDatabase()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new UiSettingsService(context);

        await service.SetAsync(UiSettingsService.SettingsPaginationKey, "{\"sqlPerformance\":50,\"agentManagement\":20,\"systemAlerts\":10}", 1, "a@test");

        var forUser1 = await new UiSettingsService(database.CreateContext()).GetAllAsync(1);
        Assert.Equal("{\"sqlPerformance\":50,\"agentManagement\":20,\"systemAlerts\":10}", forUser1[UiSettingsService.SettingsPaginationKey]);
        var rows = await context.UiSettings.AsNoTracking().Where(row => row.Key == UiSettingsService.SettingsPaginationKey).ToListAsync();
        var row = Assert.Single(rows);
        Assert.Equal("user:1", row.ScopeKey);

        // 分页设置属于个人配置：其他用户看不到，也互不影响。
        var forUser2 = await new UiSettingsService(database.CreateContext()).GetAllAsync(2);
        Assert.False(forUser2.ContainsKey(UiSettingsService.SettingsPaginationKey));
    }

    [Theory]
    [InlineData("unknown-key", "{}")]
    [InlineData("status-config", "")]
    [InlineData("status-config", "not json")]
    public async Task Set_RejectsUnknownKeyOrInvalidValue(string key, string value)
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new UiSettingsService(context);

        await Assert.ThrowsAsync<DomainException>(() => service.SetAsync(key, value, 1, "a@test"));
    }
}
