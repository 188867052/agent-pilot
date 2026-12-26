using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-211：Agent 管理（状态/任务/处理时长、心跳离线计算、指令下发与确认）。</summary>
public sealed class AgentManagementServiceTests
{
    [Fact]
    public async Task RegisterHeartbeatAndList_ComputesStatusDurationAndPendingCommands()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);

        var registered = await service.RegisterAsync(new RegisterAgentRequest("Work Buddy", "WorkBuddy"), adminId, CancellationToken.None);
        Assert.True(registered.Id > 0);
        Assert.Equal("idle", registered.Status);
        Assert.Equal("WorkBuddy", registered.AgentType);
        Assert.Equal(0, registered.DurationSeconds);

        var startedAt = DateTime.UtcNow.AddMinutes(-3);
        var working = await service.HeartbeatAsync(
            new HeartbeatRequest("Work Buddy", null, "working", "AP-211", "实现 Agent 管理模块", startedAt),
            adminId, CancellationToken.None);
        Assert.Equal("working", working.Status);
        Assert.Equal("AP-211", working.CurrentIssueKey);
        Assert.Equal("实现 Agent 管理模块", working.CurrentTask);
        Assert.InRange(working.DurationSeconds, 178, 190);

        var command = await service.CreateCommandAsync(
            new CreateAgentCommandRequest("Work Buddy", "instruction", "请汇报当前进度"),
            adminId, CancellationToken.None);
        Assert.True(command.Id > 0);
        Assert.Equal("pending", command.Status);
        Assert.Equal("instruction", command.CommandType);

        var listed = await service.ListAsync("AP-211", CancellationToken.None);
        var agent = Assert.Single(listed);
        Assert.Equal(1, agent.PendingCommands);
        Assert.Equal("working", agent.Status);

        var pending = await service.ListCommandsAsync("Work Buddy", "pending", 10, CancellationToken.None);
        var pendingCommand = Assert.Single(pending);
        Assert.Equal("请汇报当前进度", pendingCommand.Message);

        var acked = await service.AckCommandAsync(
            command.Id, new AckAgentCommandRequest("done", "已汇报进度"), adminId, CancellationToken.None);
        Assert.Equal("done", acked.Status);
        Assert.Equal("已汇报进度", acked.Result);
        Assert.NotNull(acked.ConsumedAtUtc);
        Assert.NotNull(acked.CompletedAtUtc);
        Assert.Equal(0, (await service.ListAsync("Work Buddy", CancellationToken.None))[0].PendingCommands);
    }

    [Fact]
    public async Task StartStopCommands_UpdateAgentState_OnceAcknowledged()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);
        await service.RegisterAsync(new RegisterAgentRequest("千问Go-3号", "千问Go"), adminId, CancellationToken.None);
        await service.HeartbeatAsync(
            new HeartbeatRequest("千问Go-3号", null, "working", "AP-211", "处理中", null),
            adminId, CancellationToken.None);

        var stop = await service.CreateCommandAsync(
            new CreateAgentCommandRequest("千问Go-3号", "stop", null), adminId, CancellationToken.None);
        Assert.Equal("结束工作", stop.Message);
        var stopped = await service.AckCommandAsync(stop.Id, new AckAgentCommandRequest("done", null), adminId, CancellationToken.None);
        Assert.Equal("done", stopped.Status);

        var afterStop = (await service.ListAsync(null, CancellationToken.None)).Single();
        Assert.Equal("stopped", afterStop.Status);
        Assert.Null(afterStop.CurrentIssueKey);
        Assert.Null(afterStop.CurrentTask);
        Assert.Equal(0, afterStop.DurationSeconds);

        var start = await service.CreateCommandAsync(
            new CreateAgentCommandRequest("千问Go-3号", "start", null), adminId, CancellationToken.None);
        Assert.Equal("开始工作", start.Message);
        await service.AckCommandAsync(start.Id, new AckAgentCommandRequest("done", null), adminId, CancellationToken.None);
        var afterStart = (await service.ListAsync(null, CancellationToken.None)).Single();
        Assert.Equal("idle", afterStart.Status);
    }

    [Fact]
    public async Task OfflineAgent_IsReportedOffline_WhenHeartbeatExpires()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);
        await service.HeartbeatAsync(
            new HeartbeatRequest("Cloud Agent", "Cloud", "working", "AP-1", "长任务", null),
            adminId, CancellationToken.None);

        var entity = await context.Agents.SingleAsync(item => item.Name == "Cloud Agent");
        entity.LastHeartbeatAtUtc = DateTime.UtcNow.AddMinutes(-10);
        await context.SaveChangesAsync();

        var listed = await service.ListAsync(null, CancellationToken.None);
        Assert.Equal("offline", Assert.Single(listed).Status);
    }

    [Fact]
    public async Task InvalidCommandsAndStatuses_ThrowDomainException()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);
        await service.RegisterAsync(new RegisterAgentRequest("Work Buddy", "WorkBuddy"), adminId, CancellationToken.None);

        await Assert.ThrowsAsync<DomainException>(() => service.RegisterAsync(
            new RegisterAgentRequest(" ", null), adminId, CancellationToken.None));
        await Assert.ThrowsAsync<DomainException>(() => service.HeartbeatAsync(
            new HeartbeatRequest("Work Buddy", null, "busy", null, null, null), adminId, CancellationToken.None));
        await Assert.ThrowsAsync<DomainException>(() => service.CreateCommandAsync(
            new CreateAgentCommandRequest("Work Buddy", "pause", "x"), adminId, CancellationToken.None));
        await Assert.ThrowsAsync<DomainException>(() => service.CreateCommandAsync(
            new CreateAgentCommandRequest("Work Buddy", "instruction", " "), adminId, CancellationToken.None));
        var missing = await Assert.ThrowsAsync<DomainException>(() => service.CreateCommandAsync(
            new CreateAgentCommandRequest("不存在", "start", null), adminId, CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, missing.StatusCode);
        await Assert.ThrowsAsync<DomainException>(() => service.AckCommandAsync(
            999999, new AckAgentCommandRequest("done", null), adminId, CancellationToken.None));
    }
}
