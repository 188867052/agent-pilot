using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using ViewValidator = SharedKit.Data.ViewValidator;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-317：EF Core 性能热点改用数据库 VIEW 后，统计口径必须与原有 EF 查询逐项一致。
/// </summary>
public sealed class Ap317ViewPerformanceTests
{
    [Fact]
    public async Task ProjectIssueStatsView_MatchesEfCounts_IncludingEmptyProject()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demoId = await TestSeed.ProjectIdAsync(context, "DEMO");
        var viewRows = await context.ProjectIssueStats.AsNoTracking().ToListAsync();
        Assert.Equal(await context.Projects.CountAsync(), viewRows.Count);
        Assert.All(viewRows, row => Assert.True(row.IssueCount >= 0));
        Assert.Equal(await context.ProjectMembers.CountAsync(x => x.ProjectId == demoId),
            viewRows.Single(x => x.ProjectId == demoId).MemberCount);

        // 新建无工单项目：视图仍应返回一行且全部计数为 0。
        var empty = new Project
        {
            Key = "V317",
            Name = "View Stats Empty",
            LeadUserId = adminId,
            SortOrder = 999,
            CreatedAtUtc = DateTime.UtcNow
        };
        context.Projects.Add(empty);
        await context.SaveChangesAsync();
        var emptyRow = await context.ProjectIssueStats.AsNoTracking()
            .SingleAsync(x => x.ProjectId == empty.Id);
        Assert.Equal(0, emptyRow.IssueCount);
        Assert.Equal(0, emptyRow.OpenIssueCount);
        Assert.Equal(0, emptyRow.TodoCount);
        Assert.Equal(0, emptyRow.MemberCount);

        // 与 ProjectService.ListAsync 的结果逐项一致（含新增进行中工单后的增量）。
        var service = new ProjectService(context, new ProjectAccessService(context), TestDatabase.CreateMapper());
        foreach (var category in new[] { ColumnCategory.Todo, ColumnCategory.InProgress, ColumnCategory.WaitingReply,
                     ColumnCategory.PendingRelease, ColumnCategory.Testing, ColumnCategory.PendingReview, ColumnCategory.Closed })
        {
            var column = new BoardColumn
            {
                ProjectId = demoId,
                Name = "V317-" + category,
                Category = category,
                SortOrder = 50
            };
            context.BoardColumns.Add(column);
            await context.SaveChangesAsync();
            context.Issues.Add(new Issue
            {
                ProjectId = demoId,
                Number = 9000 + (int)category,
                Title = "视图统计验证-" + category,
                ColumnId = column.Id,
                ReporterId = adminId,
                Type = IssueType.Task,
                Priority = IssuePriority.Medium,
                Rank = 200000 + (int)category,
                CreatedAtUtc = DateTime.UtcNow,
                UpdatedAtUtc = DateTime.UtcNow
            });
            await context.SaveChangesAsync();
        }

        var expected = await context.Issues.AsNoTracking()
            .Where(x => x.ProjectId == demoId)
            .Select(x => new { x.Column!.Category })
            .ToListAsync();
        var summary = (await service.ListAsync(adminId, CancellationToken.None)).Single(x => x.Key == "DEMO");
        Assert.Equal(expected.Count, summary.IssueCount);
        Assert.Equal(expected.Count(x => x.Category != ColumnCategory.PendingReview && x.Category != ColumnCategory.Closed),
            summary.OpenIssueCount);
        Assert.Equal(expected.Count(x => x.Category == ColumnCategory.Todo), summary.TodoCount);
        Assert.Equal(expected.Count(x => x.Category == ColumnCategory.InProgress), summary.InProgressCount);
        Assert.Equal(expected.Count(x => x.Category == ColumnCategory.WaitingReply), summary.WaitingReplyCount);
        Assert.Equal(expected.Count(x => x.Category == ColumnCategory.PendingRelease), summary.PendingReleaseCount);
        Assert.Equal(expected.Count(x => x.Category == ColumnCategory.Testing), summary.TestingCount);
        Assert.Equal(expected.Count(x => x.Category == ColumnCategory.PendingReview), summary.DoneCount);
        Assert.Equal(expected.Count(x => x.Category == ColumnCategory.Closed), summary.CloseCount);
    }

    [Fact]
    public async Task IssueDashboardFactsView_UsesSingleScanWithoutCorrelatedSubqueries()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demoId = await TestSeed.ProjectIdAsync(context, "DEMO");

        var sql = context.IssueDashboardFacts.AsNoTracking()
            .Where(x => x.ProjectId == demoId)
            .ToQueryString();
        Assert.Contains("vwIssueDashboardFacts", sql);
        Assert.DoesNotContain("SELECT (", sql, StringComparison.OrdinalIgnoreCase);

        var facts = await context.IssueDashboardFacts.AsNoTracking()
            .Where(x => x.ProjectId == demoId)
            .ToListAsync();
        Assert.Equal(await context.Issues.CountAsync(x => x.ProjectId == demoId), facts.Count);
        Assert.All(facts, fact =>
        {
            Assert.NotNull(fact.ColumnCategory);
            Assert.True(fact.StoryPoints >= 0);
        });

        // DashboardService 与 SprintService 走视图后统计口径与直接查 Issues 一致。
        var dashboard = await new DashboardService(context, new ProjectAccessService(context))
            .GetAsync("DEMO", adminId, CancellationToken.None);
        var rawIssues = await context.Issues.AsNoTracking()
            .Where(x => x.ProjectId == demoId)
            .Select(x => new { x.Column!.Category })
            .ToListAsync();
        Assert.Equal(rawIssues.Count, dashboard.TotalIssues);
        Assert.Equal(rawIssues.Count(x => x.Category == ColumnCategory.PendingReview || x.Category == ColumnCategory.Closed),
            dashboard.DoneIssues);
        Assert.Equal(rawIssues.Count, dashboard.ByStatus.Sum(x => x.Count));
    }

    [Fact]
    public void ViewRunner_ValidatesViewsDirectory()
    {
        var dir = Path.Combine(TestDatabase.ResolveMigrationsPath(), "Views");
        var result = ViewValidator.ValidateDirectory(dir);
        Assert.True(result.IsValid, string.Join("; ", result.Errors));
        var names = result.Scripts.Select(script => script.ViewName).ToList();
        Assert.Contains("vwProjectIssueStats", names);
        Assert.Contains("vwIssueDashboardFacts", names);
    }
}
