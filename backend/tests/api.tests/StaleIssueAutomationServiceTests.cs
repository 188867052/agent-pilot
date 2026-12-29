using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class StaleIssueAutomationServiceTests
{
    private const string AgentEmail = "agent@sso.com";

    [Fact]
    public async Task Defaults_EnabledWithThreeHours_AndCountsStaleInProgressIssues()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var seed = await SeedIssuesAsync(context);
        var service = new StaleIssueAutomationService(context);

        var state = await service.GetStateAsync();

        Assert.True(state.Enabled);
        Assert.Equal(3, state.ThresholdHours);
        Assert.Equal(1, state.StaleCount);
        Assert.Empty(state.Logs);

        // 阈值调大后，原来 4 小时未更新的 issue 不再符合条件；调小则重新命中。
        var relaxed = await service.UpdateSettingsAsync(true, 5);
        Assert.Equal(5, relaxed.ThresholdHours);
        Assert.Equal(0, relaxed.StaleCount);

        var strict = await service.UpdateSettingsAsync(true, 2);
        Assert.Equal(2, strict.StaleCount);
        Assert.NotNull(seed);
    }

    [Fact]
    public async Task UpdateSettings_RejectsOutOfRangeHours()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new StaleIssueAutomationService(context);

        await Assert.ThrowsAsync<DomainException>(() => service.UpdateSettingsAsync(true, 0));
        await Assert.ThrowsAsync<DomainException>(() => service.UpdateSettingsAsync(true, 721));
    }

    [Fact]
    public async Task RunAsync_MovesOnlyStaleInProgressIssuesToTodo_WithCommentHistoryAndLog()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var seeded = await SeedIssuesAsync(context);
        var service = new StaleIssueAutomationService(context);
        var todoColumnId = await TestSeed.ColumnIdAsync(context, "AP", "Todo");
        var inProgressColumnId = await TestSeed.ColumnIdAsync(context, "AP", "In Progress");

        // 停用后自动调度不执行。
        await service.UpdateSettingsAsync(false, 3);
        var skipped = await service.RunAsync("auto");
        Assert.False(skipped.Executed);
        Assert.Equal(0, skipped.AffectedCount);
        await using (var verify = database.CreateContext())
        {
            Assert.Equal(inProgressColumnId, await verify.Issues.Where(i => i.Id == seeded.StaleIssueId).Select(i => i.ColumnId).SingleAsync());
        }

        // 关闭开关时手动触发仍会执行。
        var result = await service.RunAsync("manual");
        Assert.True(result.Executed);
        Assert.Equal(1, result.AffectedCount);
        Assert.Equal([seeded.StaleIssueKey], result.AffectedIssues);
        Assert.Contains(seeded.StaleIssueKey, result.Message);
        Assert.Contains("3 小时", result.Message);

        await using var after = database.CreateContext();
        var stale = await after.Issues.Include(i => i.Column).SingleAsync(i => i.Id == seeded.StaleIssueId);
        Assert.Equal(todoColumnId, stale.ColumnId);
        Assert.Equal("Todo", stale.Column!.Name);
        Assert.Null(stale.CompletedAtUtc);
        Assert.True((DateTime.UtcNow - stale.UpdatedAtUtc).TotalMinutes < 1);

        var fresh = await after.Issues.SingleAsync(i => i.Id == seeded.FreshIssueId);
        Assert.Equal(inProgressColumnId, fresh.ColumnId);
        var done = await after.Issues.SingleAsync(i => i.Id == seeded.DoneIssueId);
        Assert.NotEqual(todoColumnId, done.ColumnId);

        var comment = await after.Comments.SingleAsync(c => c.IssueId == seeded.StaleIssueId);
        Assert.Equal(seeded.AgentUserId, comment.AuthorId);
        Assert.Contains("[Agent Pilot 自动任务]", comment.Body);
        Assert.Contains("超过 3 小时未更新", comment.Body);
        Assert.Contains("进行中 → 待办", comment.Body);

        var history = await after.IssueHistories.SingleAsync(h => h.IssueId == seeded.StaleIssueId);
        Assert.Equal("columnId", history.Field);
        Assert.Equal("状态", history.FieldLabel);
        Assert.Equal("In Progress", history.OldValue);
        Assert.Equal("Todo", history.NewValue);

        var log = await after.AutomationRunLogs.SingleAsync();
        Assert.Equal(StaleIssueAutomationService.TaskKey, log.TaskKey);
        Assert.Equal("manual", log.Trigger);
        Assert.Equal(1, log.AffectedCount);
        Assert.Contains(seeded.StaleIssueKey, log.Message);

        // 再次手动触发：已回退的 issue 不再重复处理，但记录一条 0 变更日志。
        var second = await service.RunAsync("manual");
        Assert.True(second.Executed);
        Assert.Equal(0, second.AffectedCount);
        Assert.Empty(second.AffectedIssues);
        Assert.Contains("没有超过 3 小时", second.Message);
        Assert.Equal(2, second.State.Logs.Count);
        Assert.Equal(1, await after.Comments.CountAsync(c => c.IssueId == seeded.StaleIssueId));
    }

    [Fact]
    public async Task GetLogsAsync_PaginatesNewestFirst_AndClearLogsAsync_RemovesAllLogs()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTime.UtcNow;
        for (var i = 1; i <= 25; i++)
        {
            context.AutomationRunLogs.Add(new AutomationRunLog
            {
                TaskKey = StaleIssueAutomationService.TaskKey,
                Trigger = i % 2 == 0 ? "auto" : "manual",
                RanAtUtc = now.AddMinutes(-i),
                AffectedCount = 0,
                Message = $"log-{i}"
            });
        }
        await context.SaveChangesAsync();
        var service = new StaleIssueAutomationService(context);

        var first = await service.GetLogsAsync(1, 10);
        Assert.Equal(25, first.Total);
        Assert.Equal(1, first.Page);
        Assert.Equal(10, first.PageSize);
        Assert.Equal(10, first.Items.Count);
        Assert.Equal("log-1", first.Items[0].Message);

        var last = await service.GetLogsAsync(3, 10);
        Assert.Equal(3, last.Page);
        Assert.Equal(5, last.Items.Count);
        Assert.Equal("log-25", last.Items[^1].Message);

        var clamped = await service.GetLogsAsync(0, 999);
        Assert.Equal(1, clamped.Page);
        Assert.Equal(StaleIssueAutomationService.MaxLogPageSize, clamped.PageSize);

        var cleaned = await service.ClearLogsAsync();
        Assert.Equal(25, cleaned.DeletedCount);
        Assert.Contains("25", cleaned.Message);
        var empty = await service.GetLogsAsync(1, 10);
        Assert.Equal(0, empty.Total);
        Assert.Empty(empty.Items);
    }

    [Fact]
    public async Task RunAsync_AP304_SkipsStaleIssueWithHeartbeatLock_AndRevertsAfterHeartbeatExpires()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var seeded = await SeedIssuesAsync(context);
        var now = DateTime.UtcNow;
        context.Agents.Add(new Agent
        {
            Name = "Work Buddy",
            AgentType = "WorkBuddy",
            Status = "working",
            CurrentIssueKey = seeded.StaleIssueKey,
            CurrentTask = "长构建 / 部署",
            WorkStartedAtUtc = now.AddHours(-4),
            LastHeartbeatAtUtc = now.AddMinutes(-1),
            CreatedAtUtc = now.AddHours(-4),
            UpdatedAtUtc = now.AddMinutes(-1)
        });
        await context.SaveChangesAsync();
        var service = new StaleIssueAutomationService(context);
        var inProgressColumnId = await TestSeed.ColumnIdAsync(context, "AP", "In Progress");
        var todoColumnId = await TestSeed.ColumnIdAsync(context, "AP", "Todo");

        // 心跳仍在宽限窗口内且 CurrentIssueKey 指向该工单（处理中锁定）：不计入待回退数量，执行时跳过。
        var state = await service.GetStateAsync();
        Assert.Equal(0, state.StaleCount);
        var skipped = await service.RunAsync("manual");
        Assert.True(skipped.Executed);
        Assert.Equal(0, skipped.AffectedCount);
        Assert.Empty(skipped.AffectedIssues);
        Assert.Contains("已跳过", skipped.Message);
        Assert.Contains("心跳活跃", skipped.Message);
        Assert.Contains(seeded.StaleIssueKey, skipped.Message);
        Assert.Contains("宽限 10 分钟", skipped.Message);
        await using (var verify = database.CreateContext())
        {
            Assert.Equal(inProgressColumnId, await verify.Issues.Where(i => i.Id == seeded.StaleIssueId).Select(i => i.ColumnId).SingleAsync());
            Assert.Equal(0, await verify.Comments.CountAsync(c => c.IssueId == seeded.StaleIssueId));
        }

        // 心跳超出宽限窗口（默认 10 分钟）：不再视为活跃，按阈值回退；评论写明原因与最近活动时间。
        await context.Agents.ExecuteUpdateAsync(setters => setters.SetProperty(agent => agent.LastHeartbeatAtUtc, now.AddMinutes(-15)));
        var reverted = await service.RunAsync("manual");
        Assert.Equal(1, reverted.AffectedCount);
        Assert.Equal([seeded.StaleIssueKey], reverted.AffectedIssues);
        Assert.Contains("已将 1 个", reverted.Message);
        await using var after = database.CreateContext();
        Assert.Equal(todoColumnId, await after.Issues.Where(i => i.Id == seeded.StaleIssueId).Select(i => i.ColumnId).SingleAsync());
        var comment = await after.Comments.SingleAsync(c => c.IssueId == seeded.StaleIssueId);
        Assert.Contains("超过 3 小时未更新", comment.Body);
        Assert.Contains("最近 10 分钟内无 Agent 心跳或处理活动", comment.Body);
        Assert.Contains("最近活动时间", comment.Body);
        var history = await after.IssueHistories.SingleAsync(h => h.IssueId == seeded.StaleIssueId);
        Assert.Equal("In Progress", history.OldValue);
        Assert.Equal("Todo", history.NewValue);
    }

    [Fact]
    public async Task RunAsync_AP304_SkipsStaleIssueWithRecentActivityLog_AndRevertsWhenOutsideGrace()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var seeded = await SeedIssuesAsync(context);
        var now = DateTime.UtcNow;
        context.AgentActivityLogs.Add(new AgentActivityLog
        {
            ProjectName = "Agent Pilot",
            AgentName = "Work Buddy",
            IssueKey = seeded.StaleIssueKey,
            StartedAtUtc = now.AddMinutes(-8),
            FinishedAtUtc = now.AddMinutes(-2),
            ProcessedAtUtc = now.AddMinutes(-2),
            CreatedAtUtc = now.AddMinutes(-2),
            Summary = "部署与线上校验"
        });
        await context.SaveChangesAsync();
        var service = new StaleIssueAutomationService(context);

        // 宽限窗口内有该工单的处理活动日志：跳过回退（无心跳信号也可保护）。
        var state = await service.GetStateAsync();
        Assert.Equal(0, state.StaleCount);
        var skipped = await service.RunAsync("manual");
        Assert.Equal(0, skipped.AffectedCount);
        Assert.Contains("已跳过", skipped.Message);
        Assert.Contains("处理活动", skipped.Message);
        Assert.Contains(seeded.StaleIssueKey, skipped.Message);

        // 活动日志全部落到宽限窗口之外：恢复回退。
        await context.AgentActivityLogs.ExecuteUpdateAsync(setters => setters
            .SetProperty(log => log.StartedAtUtc, now.AddMinutes(-35))
            .SetProperty(log => log.FinishedAtUtc, now.AddMinutes(-30))
            .SetProperty(log => log.ProcessedAtUtc, now.AddMinutes(-30))
            .SetProperty(log => log.CreatedAtUtc, now.AddMinutes(-30)));
        var reverted = await service.RunAsync("manual");
        Assert.Equal(1, reverted.AffectedCount);
        Assert.Equal([seeded.StaleIssueKey], reverted.AffectedIssues);
    }

    [Fact]
    public async Task AP304_HeartbeatGraceMinutes_ReadsSystemVariable_WithDefaultAndClamp_AndControlsSkip()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var seeded = await SeedIssuesAsync(context);
        var now = DateTime.UtcNow;
        var service = new StaleIssueAutomationService(context);

        // 未配置（种子默认行被删除）时回退默认 10 分钟；种子默认值本身也是 10。
        await context.SystemVariables.Where(item => item.Key == StaleIssueAutomationService.HeartbeatGraceMinutesKey).ExecuteDeleteAsync();
        Assert.Equal(StaleIssueAutomationService.DefaultHeartbeatGraceMinutes, await service.GetHeartbeatGraceMinutesAsync());

        // 系统变量配置为 30 分钟，且工单 20 分钟前有处理活动：默认 10 分钟下本应回退，30 分钟窗口下算活跃 → 跳过。
        var variable = new SystemVariable
        {
            Key = StaleIssueAutomationService.HeartbeatGraceMinutesKey,
            Value = "30",
            UpdatedAtUtc = now
        };
        context.SystemVariables.Add(variable);
        context.AgentActivityLogs.Add(new AgentActivityLog
        {
            ProjectName = "Agent Pilot",
            AgentName = "千问Go-3号",
            IssueKey = seeded.StaleIssueKey,
            StartedAtUtc = now.AddMinutes(-25),
            FinishedAtUtc = now.AddMinutes(-20),
            ProcessedAtUtc = now.AddMinutes(-20),
            CreatedAtUtc = now.AddMinutes(-20),
            Summary = "长时间调研"
        });
        await context.SaveChangesAsync();
        Assert.Equal(30, await service.GetHeartbeatGraceMinutesAsync());
        var skipped = await service.RunAsync("manual");
        Assert.Equal(0, skipped.AffectedCount);
        Assert.Contains("宽限 30 分钟", skipped.Message);
        Assert.Contains("处理活动", skipped.Message);

        // 把窗口收紧到 5 分钟：同一份活动记录落到窗口外，恢复回退。
        await context.SystemVariables.ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Value, "5"));
        Assert.Equal(5, await service.GetHeartbeatGraceMinutesAsync());
        var reverted = await service.RunAsync("manual");
        Assert.Equal(1, reverted.AffectedCount);
        Assert.Equal([seeded.StaleIssueKey], reverted.AffectedIssues);

        // 非法值回退默认 10；越界值夹在 1~120。
        await context.SystemVariables.ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Value, "abc"));
        Assert.Equal(StaleIssueAutomationService.DefaultHeartbeatGraceMinutes, await service.GetHeartbeatGraceMinutesAsync());
        await context.SystemVariables.ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Value, "999"));
        Assert.Equal(StaleIssueAutomationService.MaxHeartbeatGraceMinutes, await service.GetHeartbeatGraceMinutesAsync());
        await context.SystemVariables.ExecuteUpdateAsync(setters => setters.SetProperty(item => item.Value, "0"));
        Assert.Equal(StaleIssueAutomationService.MinHeartbeatGraceMinutes, await service.GetHeartbeatGraceMinutesAsync());
    }

    private sealed record SeededIssues(int StaleIssueId, string StaleIssueKey, int FreshIssueId, int DoneIssueId, int AgentUserId);

    private static async Task<SeededIssues> SeedIssuesAsync(AppDbContext context)
    {
        var agent = await context.Users.FirstOrDefaultAsync(u => u.Email == AgentEmail);
        if (agent is null)
        {
            agent = new User
            {
                Email = AgentEmail,
                DisplayName = "Agent",
                PasswordHash = "test",
                AvatarColor = "#2563eb",
                CreatedAtUtc = DateTime.UtcNow
            };
            context.Users.Add(agent);
            await context.SaveChangesAsync();
        }

        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var projectId = await TestSeed.ProjectIdAsync(context, "AP");
        var inProgressId = await TestSeed.ColumnIdAsync(context, "AP", "In Progress");
        var doneId = await TestSeed.ColumnIdAsync(context, "AP", "Pending Verification");
        var now = DateTime.UtcNow;
        // 基线演示数据里已有较早的 In Progress issue，先统一刷新为刚更新，避免干扰本用例的计数。
        await context.Issues.ExecuteUpdateAsync(setters => setters.SetProperty(i => i.UpdatedAtUtc, now));
        var existingMax = await context.Issues.Where(i => i.ProjectId == projectId).MaxAsync(i => (int?)i.Number) ?? 0;

        var stale = NewIssue(projectId, existingMax + 1001, "超时未更新 issue", inProgressId, adminId, now.AddHours(-4));
        var fresh = NewIssue(projectId, existingMax + 1002, "刚更新 issue", inProgressId, adminId, now.AddHours(-2.5));
        var done = NewIssue(projectId, existingMax + 1003, "已完成 issue", doneId, adminId, now.AddHours(-8));
        context.Issues.AddRange(stale, fresh, done);
        await context.SaveChangesAsync();
        return new SeededIssues(stale.Id, $"AP-{stale.Number}", fresh.Id, done.Id, agent.Id);
    }

    private static Issue NewIssue(int projectId, int number, string title, int columnId, int reporterId, DateTime updatedAtUtc) => new()
    {
        ProjectId = projectId,
        Number = number,
        Title = title,
        Type = IssueType.Task,
        Priority = IssuePriority.Medium,
        ColumnId = columnId,
        ReporterId = reporterId,
        AutoExecute = true,
        CreatedAtUtc = updatedAtUtc,
        UpdatedAtUtc = updatedAtUtc
    };
}
