using AgentPilot.Api.Contracts;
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
        Assert.Equal("开发 Agent", registered.AgentType);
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
    public async Task AP384_AgentConfiguration_RoleDefaultPromptAndDuplicate()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);

        // AP-384（管理员评论 #3399）：每个项目角色默认预置一条提示词，由初始化 SQL 脚本（Seeds/AgentRolePrompts_seed.sql）写入数据库。
        var seededRolePrompts = await context.AgentRolePrompts.AsNoTracking().ToListAsync();
        Assert.Equal(4, seededRolePrompts.Count);
        foreach (var role in AgentProjectRoles.All)
        {
            var row = Assert.Single(seededRolePrompts, item => item.Role == role);
            Assert.False(string.IsNullOrWhiteSpace(row.Prompt));
            Assert.NotEqual(DateTime.MinValue, row.UpdatedAtUtc);
        }

        // 未设置专属提示词时自动继承角色默认提示词，且 register/heartbeat 返回生效提示词。
        var registered = await service.RegisterAsync(new RegisterAgentRequest("Dev-1", "开发 Agent"), adminId, CancellationToken.None);
        Assert.Equal("Dev-1", registered.DisplayName);
        Assert.True(registered.UseRoleDefaultPrompt);
        Assert.Contains("原子领取", registered.Prompt);

        // 角色默认提示词可配置并即时生效。
        var savedRole = await service.SaveRolePromptAsync(
            new SaveAgentRolePromptRequest("开发 Agent", "按 AP-384 提示词工作"), CancellationToken.None);
        Assert.Equal("按 AP-384 提示词工作", savedRole.Prompt);
        var config = await service.GetConfigAsync("Dev-1", CancellationToken.None);
        Assert.Equal("按 AP-384 提示词工作", config.Prompt);

        // 配置专属提示词与显示名称、复制新增。
        var updated = await service.UpdateAsync(
            config.Id, new UpdateAgentRequest("开发一号", "开发 Agent", "专属指令", false), adminId, CancellationToken.None);
        Assert.Equal("开发一号", updated.DisplayName);
        Assert.Equal("专属指令", updated.Prompt);
        Assert.False(updated.UseRoleDefaultPrompt);

        var duplicated = await service.DuplicateAsync(updated.Id, "Dev-2", adminId, CancellationToken.None);
        Assert.Equal("开发一号（副本）", duplicated.DisplayName);
        Assert.Equal("专属指令", duplicated.Prompt);
        Assert.Equal("Dev-1", duplicated.SourceAgentName);

        var created = await service.CreateAsync(
            new CreateAgentRequest("Dev-3", null, "测试 Agent", null, "Dev-2"), adminId, CancellationToken.None);
        Assert.Equal("测试 Agent", created.AgentType);
        Assert.Equal("Dev-2", created.SourceAgentName);
        Assert.Equal("专属指令", created.Prompt);
        Assert.False(created.UseRoleDefaultPrompt);

        // 切回角色默认提示词。
        var reverted = await service.UpdateAsync(
            duplicated.Id, new UpdateAgentRequest(null, null, null, true), adminId, CancellationToken.None);
        Assert.True(reverted.UseRoleDefaultPrompt);
        Assert.Equal("按 AP-384 提示词工作", reverted.Prompt);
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

    [Fact]
    public async Task QueryCommands_SearchesSortsAndPaginates()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);
        await service.RegisterAsync(new RegisterAgentRequest("Work Buddy", "WorkBuddy"), adminId, CancellationToken.None);
        await service.RegisterAsync(new RegisterAgentRequest("千问Go-3号", "千问Go"), adminId, CancellationToken.None);

        var first = await service.CreateCommandAsync(
            new CreateAgentCommandRequest("Work Buddy", "instruction", "整理今日工单"), adminId, CancellationToken.None);
        await service.CreateCommandAsync(
            new CreateAgentCommandRequest("千问Go-3号", "start", null), adminId, CancellationToken.None);
        var third = await service.CreateCommandAsync(
            new CreateAgentCommandRequest("Work Buddy", "instruction", "汇报 AP-279 进展"), adminId, CancellationToken.None);
        await service.AckCommandAsync(first.Id, new AckAgentCommandRequest("done", "已完成整理"), adminId, CancellationToken.None);

        // 搜索：命中指令内容 / 执行结果
        var byMessage = await service.QueryCommandsAsync("AP-279", null, null, null, null, 1, 20, CancellationToken.None);
        Assert.Equal(1, byMessage.Total);
        Assert.Equal(third.Id, Assert.Single(byMessage.Items).Id);
        Assert.Equal(1, byMessage.Page);
        Assert.Equal(20, byMessage.PageSize);
        Assert.Equal(1, byMessage.TotalPages);

        var byResult = await service.QueryCommandsAsync("已完成整理", null, null, null, null, 1, 20, CancellationToken.None);
        Assert.Equal(first.Id, Assert.Single(byResult.Items).Id);

        // 默认按创建时间倒序 + 分页（总 3 条，每页 2 条）
        var page1 = await service.QueryCommandsAsync(null, null, null, null, null, 1, 2, CancellationToken.None);
        Assert.Equal(3, page1.Total);
        Assert.Equal(2, page1.TotalPages);
        Assert.Equal(2, page1.Items.Count);
        Assert.Equal(third.Id, page1.Items[0].Id);
        var page2 = await service.QueryCommandsAsync(null, null, null, null, null, 2, 2, CancellationToken.None);
        Assert.Equal(first.Id, Assert.Single(page2.Items).Id);

        // 排序：按指令类型升序（instruction < start），时间升序最早在前
        var byType = await service.QueryCommandsAsync(null, null, null, "commandType", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(new[] { "instruction", "instruction", "start" }, byType.Items.Select(item => item.CommandType).ToArray());
        var oldest = await service.QueryCommandsAsync(null, null, null, "createdAt", "asc", 1, 20, CancellationToken.None);
        Assert.Equal(first.Id, oldest.Items[0].Id);

        // 筛选：状态 + Agent，且分页参数走 Paging 归一化
        var done = await service.QueryCommandsAsync(null, null, "done", null, null, 1, 20, CancellationToken.None);
        Assert.Equal(first.Id, Assert.Single(done.Items).Id);
        var agentOnly = await service.QueryCommandsAsync(null, "千问Go-3号", null, null, null, 1, 20, CancellationToken.None);
        Assert.Equal("start", Assert.Single(agentOnly.Items).CommandType);
        var clamped = await service.QueryCommandsAsync(null, null, null, null, null, -3, 999, CancellationToken.None);
        Assert.Equal(1, clamped.Page);
        Assert.Equal(100, clamped.PageSize);
    }

    [Fact]
    public async Task CheckHeartbeats_FlagsOverdueAgents_WithFiveMinuteInterval()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);
        await service.HeartbeatAsync(
            new HeartbeatRequest("Work Buddy", "WorkBuddy", "working", "AP-281", "实现心跳检测", null),
            adminId, CancellationToken.None);
        await service.HeartbeatAsync(
            new HeartbeatRequest("千问Go-3号", "千问Go", "idle", null, null, null),
            adminId, CancellationToken.None);

        var now = DateTime.UtcNow;
        var overdueAgent = await context.Agents.SingleAsync(item => item.Name == "Work Buddy");
        overdueAgent.LastHeartbeatAtUtc = now.AddMinutes(-7);
        var healthyAgent = await context.Agents.SingleAsync(item => item.Name == "千问Go-3号");
        healthyAgent.LastHeartbeatAtUtc = now.AddMinutes(-4);
        await context.SaveChangesAsync();

        Assert.Equal(TimeSpan.FromMinutes(5), AgentManagementService.HeartbeatInterval);
        Assert.Equal(AgentManagementService.HeartbeatInterval, AgentManagementService.OfflineAfter);

        // AP-281：每次心跳上报都会在 AgentHeartbeats 表落一条状态记录。
        var buddy = await context.Agents.SingleAsync(item => item.Name == "Work Buddy");
        var records = await context.AgentHeartbeats.Where(item => item.AgentId == buddy.Id).ToListAsync();
        var record = Assert.Single(records);
        Assert.Equal("Work Buddy", record.AgentName);
        Assert.Equal("working", record.Status);
        Assert.Equal("AP-281", record.CurrentIssueKey);
        Assert.Equal("实现心跳检测", record.CurrentTask);
        Assert.NotNull(record.WorkStartedAtUtc);
        var other = await context.Agents.SingleAsync(item => item.Name == "千问Go-3号");
        Assert.Single(await context.AgentHeartbeats.Where(item => item.AgentId == other.Id).ToListAsync());

        var check = await service.CheckHeartbeatsAsync(null, CancellationToken.None);
        Assert.Equal(300, check.HeartbeatIntervalSeconds);
        Assert.Equal(2, check.Total);
        Assert.Equal(1, check.OverdueCount);
        Assert.Equal(1, check.OnlineCount);
        Assert.Equal(0, check.StoppedCount);

        var overdue = check.Agents.Single(item => item.Name == "Work Buddy");
        Assert.True(overdue.HeartbeatOverdue);
        Assert.Equal("offline", overdue.Status);
        Assert.InRange(overdue.SecondsSinceHeartbeat, 419, 425);
        Assert.InRange(overdue.OverdueSeconds, 119, 125);
        Assert.Equal(overdue.LastHeartbeatAtUtc + AgentManagementService.HeartbeatInterval, overdue.NextHeartbeatDueAtUtc);

        // 4 分钟前上报仍在 5 分钟周期内，不算超时。
        var healthy = check.Agents.Single(item => item.Name == "千问Go-3号");
        Assert.False(healthy.HeartbeatOverdue);
        Assert.Equal("idle", healthy.Status);
        Assert.Equal(0, healthy.OverdueSeconds);
        Assert.InRange(healthy.SecondsSinceHeartbeat, 239, 245);

        var single = await service.CheckHeartbeatsAsync("千问Go-3号", CancellationToken.None);
        Assert.Equal("千问Go-3号", Assert.Single(single.Agents).Name);
        Assert.Equal(1, single.Total);

        await Assert.ThrowsAsync<DomainException>(() => service.CheckHeartbeatsAsync("不存在的 Agent", CancellationToken.None));
    }

    [Fact]
    public async Task ListActiveAgents_ReturnsHeartbeatTaskIssueTitleAndCounts_OrderedByActivity()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);
        var issue = await context.Issues.Include(item => item.Project).FirstAsync(item => item.Project!.Key == "DEMO");
        var issueKey = $"DEMO-{issue.Number}";

        // AP-282：工作中、空闲、已停止三种状态各登记一个 Agent，并给工作中 Agent 下发一条待领取指令。
        await service.HeartbeatAsync(
            new HeartbeatRequest("Work Buddy", "WorkBuddy", "working", issueKey, "实现活跃 Agent 列表", DateTime.UtcNow.AddMinutes(-2)),
            adminId, CancellationToken.None);
        await service.CreateCommandAsync(new CreateAgentCommandRequest("Work Buddy", "instruction", "汇报进度"), adminId, CancellationToken.None);
        await service.HeartbeatAsync(new HeartbeatRequest("千问Go-3号", "千问Go", "idle", null, null, null), adminId, CancellationToken.None);
        await service.HeartbeatAsync(new HeartbeatRequest("已下线 Agent", "WorkBuddy", "stopped", null, null, null), adminId, CancellationToken.None);

        var list = await service.ListActiveAgentsAsync(CancellationToken.None);
        Assert.Equal(300, list.HeartbeatIntervalSeconds);
        Assert.Equal(3, list.Total);
        Assert.Equal(2, list.ActiveCount);
        Assert.Equal(1, list.WorkingCount);
        Assert.Equal(1, list.IdleCount);
        Assert.Equal(0, list.OfflineCount);
        Assert.Equal(1, list.StoppedCount);

        // 排序：工作中 → 空闲 → 已停止。
        Assert.Equal(["Work Buddy", "千问Go-3号", "已下线 Agent"], list.Agents.Select(item => item.Name).ToArray());

        var working = list.Agents[0];
        Assert.True(working.Id > 0);
        Assert.Equal("开发 Agent", working.AgentType);
        Assert.Equal("working", working.Status);
        Assert.Equal(issueKey, working.CurrentIssueKey);
        Assert.Equal(issue.Title, working.CurrentIssueTitle);
        Assert.Equal("实现活跃 Agent 列表", working.CurrentTask);
        Assert.InRange(working.DurationSeconds, 118, 130);
        Assert.InRange(working.SecondsSinceHeartbeat, 0, 5);
        Assert.False(working.HeartbeatOverdue);
        Assert.Equal(0, working.OverdueSeconds);
        Assert.Equal(1, working.PendingCommands);
        Assert.Equal(working.LastHeartbeatAtUtc + AgentManagementService.HeartbeatInterval, working.NextHeartbeatDueAtUtc);

        var stopped = list.Agents[2];
        Assert.Equal("stopped", stopped.Status);
        Assert.False(stopped.HeartbeatOverdue);
        Assert.Null(stopped.CurrentIssueKey);
        Assert.Null(stopped.CurrentIssueTitle);
    }

    [Fact]
    public async Task PurgeOffline_RemovesOnlyOfflineAgents_AndKeepsActiveAndStopped()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);

        // 工作中（有心跳）、空闲（有心跳）、已停止、离线（心跳超时）四类 Agent。
        await service.HeartbeatAsync(new HeartbeatRequest("Working Agent", "WorkBuddy", "working", "AP-1", "处理中", null), adminId, CancellationToken.None);
        await service.HeartbeatAsync(new HeartbeatRequest("Idle Agent", "WorkBuddy", "idle", null, null, null), adminId, CancellationToken.None);
        await service.HeartbeatAsync(new HeartbeatRequest("Stopped Agent", "千问Go", "stopped", null, null, null), adminId, CancellationToken.None);
        await service.HeartbeatAsync(new HeartbeatRequest("Offline Agent", "Cloud", "working", "AP-2", "长任务", null), adminId, CancellationToken.None);

        var offlineEntity = await context.Agents.SingleAsync(item => item.Name == "Offline Agent");
        offlineEntity.LastHeartbeatAtUtc = DateTime.UtcNow.AddMinutes(-10);
        await context.SaveChangesAsync();

        var result = await service.PurgeOfflineAsync(CancellationToken.None);
        Assert.Equal(1, result.Removed);
        Assert.Equal(["Offline Agent"], result.AgentNames);

        var remaining = (await service.ListAsync(null, CancellationToken.None)).Select(item => item.Name).OrderBy(name => name).ToArray();
        Assert.Equal(["Idle Agent", "Stopped Agent", "Working Agent"], remaining);
        Assert.False(await context.Agents.AnyAsync(item => item.Name == "Offline Agent"));
        Assert.False(await context.AgentHeartbeats.AnyAsync(item => item.AgentId == offlineEntity.Id));

        // 再次清理没有离线 Agent，返回 0。
        var second = await service.PurgeOfflineAsync(CancellationToken.None);
        Assert.Equal(0, second.Removed);
        Assert.Empty(second.AgentNames);
    }
}
