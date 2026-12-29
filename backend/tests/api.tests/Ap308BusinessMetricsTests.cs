using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-308：业务指标聚合——状态停留时长、当前积压、Agent 成功率与耗时趋势。</summary>
public sealed class Ap308BusinessMetricsTests
{
    [Fact]
    public async Task GetAsync_AggregatesDwellBacklogAndAgentTrend()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        await projects.CreateAsync(adminId, new CreateProjectRequest("MET", "指标项目", "AP-308 测试项目"), CancellationToken.None);

        var projectId = await TestSeed.ProjectIdAsync(context, "MET");
        var columns = await context.BoardColumns.AsNoTracking().Where(c => c.ProjectId == projectId).OrderBy(c => c.SortOrder).ToListAsync();
        var todoCol = columns.Single(c => c.Category == ColumnCategory.Todo);
        var verifyCol = columns.Single(c => c.Category == ColumnCategory.PendingReview);
        var closedCol = columns.Single(c => c.Category == ColumnCategory.Closed);

        // 工单 1：当前仍在「待办」；工单 2：已到「待验收」；工单 3：已关闭（不计入积压）。
        var issue1 = await issues.CreateAsync("MET", adminId, new CreateIssueRequest("工单1", null, null, null, todoCol.Id, null, null, null, null, null), CancellationToken.None);
        var issue2 = await issues.CreateAsync("MET", adminId, new CreateIssueRequest("工单2", null, null, null, verifyCol.Id, null, null, null, null, null), CancellationToken.None);
        await issues.CreateAsync("MET", adminId, new CreateIssueRequest("工单3", null, null, null, closedCol.Id, null, null, null, null, null), CancellationToken.None);

        // 人工写入状态历史：工单1 10 小时前进入进行中、2 小时前回到待办（停留 8 小时）；工单2 6 小时前进入待验收（停留至现在）。
        var now = DateTime.UtcNow;
        context.IssueHistories.AddRange(
            new IssueHistory { IssueId = issue1.Id, ActorId = adminId, Field = "columnId", FieldLabel = "状态", OldValue = "Todo", NewValue = "In Progress", CreatedAtUtc = now.AddHours(-10) },
            new IssueHistory { IssueId = issue1.Id, ActorId = adminId, Field = "columnId", FieldLabel = "状态", OldValue = "In Progress", NewValue = "Todo", CreatedAtUtc = now.AddHours(-2) },
            new IssueHistory { IssueId = issue2.Id, ActorId = adminId, Field = "columnId", FieldLabel = "状态", OldValue = "In Progress", NewValue = verifyCol.Name, CreatedAtUtc = now.AddHours(-6) });
        // Agent 处理日志：昨天一条（关联工单1 未交付=未成功，耗时 30 分钟）；今天一条（关联工单2 待验收=成功，耗时 10 分钟）。
        var yesterday = now.AddDays(-1);
        context.AgentActivityLogs.AddRange(
            new AgentActivityLog { ProjectName = "指标项目", AgentName = "Work Buddy", IssueKey = "MET-1", ProcessedAtUtc = yesterday, StartedAtUtc = yesterday.AddMinutes(-30), FinishedAtUtc = yesterday, Summary = "first", ReportedByUserId = adminId, CreatedAtUtc = yesterday },
            new AgentActivityLog { ProjectName = "指标项目", AgentName = "Work Buddy", IssueKey = "MET-2", ProcessedAtUtc = now, StartedAtUtc = now.AddMinutes(-10), FinishedAtUtc = now, Summary = "second", ReportedByUserId = adminId, CreatedAtUtc = now });
        await context.SaveChangesAsync();

        var service = new BusinessMetricsService(context);
        var result = await service.GetAsync("MET", 14, CancellationToken.None);

        Assert.Equal("MET", result.ProjectKey);
        Assert.Equal(14, result.Days);

        // 积压：待办 1 + 待验收 1 = 2（已关闭不计入）。
        Assert.Equal(2, result.TotalBacklog);
        Assert.Contains(result.Backlog, b => b.Status == todoCol.Name && b.Category == "Todo" && b.Count == 1);
        Assert.Contains(result.Backlog, b => b.Status == verifyCol.Name && b.Category == "PendingReview" && b.Count == 1);
        Assert.Contains(result.Backlog, b => b.Status == closedCol.Name && b.Category == "Closed" && b.Count == 1);

        // 停留时长：In Progress 一段 8 小时；待办一段约 2 小时；待验收一段约 6 小时。
        var inProgress = Assert.Single(result.StatusDwell, d => d.Status == "In Progress");
        Assert.Equal(1, inProgress.SampleCount);
        Assert.Equal(8.0, inProgress.P50Hours, 1);
        var todoDwell = Assert.Single(result.StatusDwell, d => d.Status == todoCol.Name);
        Assert.InRange(todoDwell.P50Hours, 1.8, 2.2);
        var verifyDwell = Assert.Single(result.StatusDwell, d => d.Status == verifyCol.Name);
        Assert.InRange(verifyDwell.AverageHours, 5.8, 6.2);

        // Agent 趋势：2 条记录、1 条成功（MET-2 待验收），成功率 0.5；平均耗时 20 分钟（30 与 10 的均值）。
        Assert.Equal(2, result.AgentTotalRuns);
        Assert.Equal(1, result.AgentSuccessRuns);
        Assert.Equal(0.5, result.AgentSuccessRate, 3);
        Assert.Equal(20.0, result.AgentAverageMinutes, 1);
        Assert.Equal(2, result.AgentTrend.Count);
        var day = result.AgentTrend.Single(t => t.Date == yesterday.ToString("yyyy-MM-dd"));
        Assert.Equal(1, day.TotalRuns);
        Assert.Equal(0, day.SuccessRuns);

        // 按项目过滤 + 未知项目：其他项目数据不混入；未知项目返回空结果。
        var unknown = await service.GetAsync("NOPE", 7, CancellationToken.None);
        Assert.Equal(7, unknown.Days);
        Assert.Empty(unknown.Backlog);
        Assert.Equal(0, unknown.TotalBacklog);
        Assert.Empty(unknown.StatusDwell);
        Assert.Empty(unknown.AgentTrend);

        // days 夹紧到 [1, 90]。
        var clamped = await service.GetAsync("MET", 999, CancellationToken.None);
        Assert.Equal(90, clamped.Days);
        var clampedLow = await service.GetAsync("MET", 0, CancellationToken.None);
        Assert.Equal(1, clampedLow.Days);
    }
}
