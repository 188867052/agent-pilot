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
