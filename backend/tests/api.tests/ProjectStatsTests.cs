using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>JIRA-51: 项目卡片按状态统计 TODO / In Progress / Done / Close。</summary>
public sealed class ProjectStatsTests
{
    [Fact]
    public async Task ListAsync_ReturnsCountsByStatusCategory()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var service = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demoId = await TestSeed.ProjectIdAsync(context, "DEMO");

        var expected = await context.Issues
            .Where(issue => issue.ProjectId == demoId)
            .Select(issue => new
            {
                issue.Column!.Category
            })
            .ToListAsync();

        var summary = (await service.ListAsync(adminId, CancellationToken.None))
            .Single(item => item.Key == "DEMO");
        Assert.Equal(expected.Count, summary.IssueCount);
        Assert.Equal(expected.Count(item => item.Category == ColumnCategory.Todo), summary.TodoCount);
        Assert.Equal(expected.Count(item => item.Category == ColumnCategory.InProgress), summary.InProgressCount);
        Assert.Equal(expected.Count(item => item.Category == ColumnCategory.WaitingReply), summary.WaitingReplyCount);
        Assert.Equal(expected.Count(item => item.Category == ColumnCategory.PendingRelease), summary.PendingReleaseCount);
        Assert.Equal(expected.Count(item => item.Category == ColumnCategory.Testing), summary.TestingCount);
        Assert.Equal(expected.Count(item => item.Category == ColumnCategory.PendingReview), summary.DoneCount);
        Assert.Equal(expected.Count(item => item.Category == ColumnCategory.Closed), summary.CloseCount);

        // 新增一条 In Progress 问题后，计数同步 +1。
        var inProgressColumnId = await TestSeed.ColumnIdAsync(context, "DEMO", "In Progress");
        context.Issues.Add(new Issue
        {
            ProjectId = demoId,
            Number = 999,
            Title = "统计验证问题",
            ColumnId = inProgressColumnId,
            ReporterId = adminId,
            Type = IssueType.Task,
            Priority = IssuePriority.Medium,
            Rank = 100000,
            CreatedAtUtc = DateTime.UtcNow,
            UpdatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        var after = (await service.ListAsync(adminId, CancellationToken.None))
            .Single(item => item.Key == "DEMO");
        Assert.Equal(summary.InProgressCount + 1, after.InProgressCount);
        Assert.Equal(summary.TodoCount, after.TodoCount);
        Assert.Equal(summary.DoneCount, after.DoneCount);
        Assert.Equal(summary.CloseCount, after.CloseCount);
    }
}
