using System.Security.Claims;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Data;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

/// <summary>AP-374：平台管理员模型与全局写接口鉴权（403）。</summary>
public sealed class Ap374PlatformAdminTests
{
    private static ClaimsPrincipal Principal(int userId) => new(new ClaimsIdentity(
        [new Claim(ClaimTypes.NameIdentifier, userId.ToString()), new Claim(ClaimTypes.Email, $"user{userId}@test")], "test"));

    private static T WithUser<T>(T controller, int userId) where T : ControllerBase
    {
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = Principal(userId) } };
        return controller;
    }

    private static AgentsController AgentsController(AppDbContext db, int userId)
        => WithUser(new AgentsController(new AgentManagementService(db), new PlatformAdminService(db),
            new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
            NullLogger<AgentsController>.Instance), userId);

    [Fact]
    public async Task PlatformAdminService_DetectsAdminFlag()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var normalId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        var service = new PlatformAdminService(context);
        Assert.True(await service.IsPlatformAdminAsync(adminId));
        Assert.False(await service.IsPlatformAdminAsync(normalId));
        await service.RequirePlatformAdminAsync(adminId);

        var error = await Assert.ThrowsAsync<DomainException>(() => service.RequirePlatformAdminAsync(normalId));
        Assert.Equal(StatusCodes.Status403Forbidden, error.StatusCode);
    }

    [Fact]
    public async Task PurgeOffline_Forbidden_ForNonAdmin_AndAllowedForAdmin()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var normalId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        // 非平台管理员：403，且不删除任何数据。
        var forbidden = await Assert.ThrowsAsync<DomainException>(() => AgentsController(context, normalId).PurgeOffline(CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, forbidden.StatusCode);

        // 平台管理员：调用成功。
        var ok = await AgentsController(context, adminId).PurgeOffline(CancellationToken.None);
        Assert.IsType<OkObjectResult>(ok.Result);
    }

    [Fact]
    public async Task UiSettings_SetGlobalKey_Forbidden_ForNonAdmin_ButUserKeyAllowed()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var normalId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        var service = new UiSettingsService(context);
        var controller = WithUser(new UiSettingsController(service, new PlatformAdminService(context)), normalId);

        var globalError = await Assert.ThrowsAsync<DomainException>(() =>
            controller.Set(UiSettingsService.NavVisibilityKey, new UpdateUiSettingRequest("{\"global:issues\":false}"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, globalError.StatusCode);

        // 个人配置键仍可写。
        var ok = await controller.Set(UiSettingsService.TableColumnsKey, new UpdateUiSettingRequest("{\"order\":[\"key\"],\"visible\":[\"key\"]}"), CancellationToken.None);
        Assert.IsType<OkObjectResult>(ok.Result);
    }

    [Fact]
    public async Task ApiLogsClear_And_AlertsAck_AreForbidden_ForNonAdmin()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var normalId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        var logsController = WithUser(new ApiLogsController(new ApiLogService(context), new PlatformAdminService(context)), normalId);
        var logsError = await Assert.ThrowsAsync<DomainException>(() => logsController.Clear("all", null, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, logsError.StatusCode);

        var alertsController = WithUser(new AlertsController(new SystemAlertQueryService(context), new PlatformAdminService(context)), normalId);
        var ackError = await Assert.ThrowsAsync<DomainException>(() => alertsController.Ack(1, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, ackError.StatusCode);
        var ackAllError = await Assert.ThrowsAsync<DomainException>(() => alertsController.AckAll(CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, ackAllError.StatusCode);
    }
}
