using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-309：仪表盘各维度计数由「按维度反复 Count 列表」改为「一次遍历累加」，
/// 这里用种子数据逐维度与数据库 / 内存计算比对，确保重构后口径完全一致。
/// </summary>
public sealed class DashboardAggregationTests
{
    [Fact]
    public async Task GetAsync_AP309_SinglePassCountsMatchPerDimensionAggregates()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var dashboard = new DashboardService(context, access);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var project = await context.Projects.AsNoTracking().SingleAsync(item => item.Key == "DEMO");
        var issues = await context.Issues.AsNoTracking().Include(issue => issue.Column)
            .Where(issue => issue.ProjectId == project.Id)
            .ToListAsync();

        var result = await dashboard.GetAsync("DEMO", adminId, CancellationToken.None);

        Assert.True(issues.Count > 0);
        Assert.Equal(issues.Count, result.TotalIssues);
        var expectedDone = issues.Count(issue => issue.Column!.Category is ColumnCategory.PendingReview or ColumnCategory.Closed);
        Assert.Equal(expectedDone, result.DoneIssues);
        Assert.Equal(issues.Count - expectedDone, result.OpenIssues);
        Assert.Equal(Math.Round((double)expectedDone / issues.Count, 4), result.CompletionRate);

        var expectedUnassigned = issues.Count(issue => issue.AssigneeId == null);
        Assert.Equal(expectedUnassigned, result.UnassignedIssues);
        Assert.Equal(issues.Count - expectedUnassigned, result.ByAssignee.Where(item => item.UserId != null).Sum(item => item.Count));
        Assert.Equal(expectedUnassigned > 0 ? 1 : 0, result.ByAssignee.Count(item => item.UserId == null));

        foreach (var status in result.ByStatus)
            Assert.Equal(issues.Count(issue => issue.ColumnId == status.ColumnId), status.Count);
        Assert.Equal(issues.Count, result.ByStatus.Sum(item => item.Count));

        foreach (var type in result.ByType)
            Assert.Equal(issues.Count(issue => issue.Type == type.Type), type.Count);
        Assert.Equal(issues.Count, result.ByType.Sum(item => item.Count));

        foreach (var priority in result.ByPriority)
            Assert.Equal(issues.Count(issue => issue.Priority == priority.Priority), priority.Count);
        Assert.Equal(issues.Count, result.ByPriority.Sum(item => item.Count));

        Assert.Equal(14, result.CreatedLast14Days.Count);
        foreach (var day in result.CreatedLast14Days)
            Assert.Equal(issues.Count(issue => issue.CreatedAtUtc.Date.ToString("yyyy-MM-dd") == day.Date), day.Count);

        var activeSprint = await context.Sprints.AsNoTracking()
            .FirstOrDefaultAsync(sprint => sprint.ProjectId == project.Id && sprint.State == SprintState.Active);
        if (activeSprint is null)
        {
            Assert.Null(result.ActiveSprint);
        }
        else
        {
            var sprintIssues = issues.Where(issue => issue.SprintId == activeSprint.Id).ToList();
            Assert.NotNull(result.ActiveSprint);
            Assert.Equal(activeSprint.Id, result.ActiveSprint!.Id);
            Assert.Equal(sprintIssues.Count, result.ActiveSprint.Total);
            Assert.Equal(sprintIssues.Count(issue => issue.Column!.Category is ColumnCategory.PendingReview or ColumnCategory.Closed), result.ActiveSprint.Done);
            Assert.Equal(sprintIssues.Sum(issue => issue.StoryPoints ?? 0), result.ActiveSprint.TotalPoints);
        }
    }
}
