using AgentPilot.Api.Contracts;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class IssueMultiFilterTests
{
    private static IReadOnlyList<int> Numbers(IEnumerable<IssueSummaryDto> issues) =>
        issues.Select(item => int.Parse(item.Key.Split('-')[1])).OrderBy(number => number).ToList();

    [Fact]
    public async Task Query_CombinesMultiSelectAndLegacySingleFilters()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        var byType = await issues.QueryAsync("OPS", memberId, new IssueQuery { Types = "Bug,Story" }, CancellationToken.None);
        Assert.Equal(new[] { 1, 4 }, Numbers(byType));

        var byPriority = await issues.QueryAsync("OPS", memberId, new IssueQuery { Priorities = "High,Low" }, CancellationToken.None);
        Assert.Equal(new[] { 2, 4, 5 }, Numbers(byPriority));

        var todoId = await TestSeed.ColumnIdAsync(context, "OPS", "Todo");
        var doneId = await TestSeed.ColumnIdAsync(context, "OPS", "Pending Verification");
        var byColumn = await issues.QueryAsync("OPS", memberId, new IssueQuery { ColumnIds = $"{todoId},{doneId}" }, CancellationToken.None);
        Assert.Equal(new[] { 3, 4, 5 }, Numbers(byColumn));

        var sprintId = await TestSeed.SprintIdAsync(context, "OPS", "运维迭代 1");
        var bySprint = await issues.QueryAsync("OPS", memberId, new IssueQuery { SprintIds = sprintId.ToString() }, CancellationToken.None);
        Assert.Equal(new[] { 1, 2 }, Numbers(bySprint));

        var mayaId = memberId;
        var byAssignee = await issues.QueryAsync("OPS", memberId, new IssueQuery { AssigneeIds = mayaId.ToString() }, CancellationToken.None);
        Assert.Equal(new[] { 2, 4 }, Numbers(byAssignee));

        // 旧链接的单值参数仍然生效，并与多选值取并集。
        var legacy = await issues.QueryAsync("OPS", memberId, new IssueQuery { Type = AgentPilot.Api.Models.IssueType.Bug, Types = "Story" }, CancellationToken.None);
        Assert.Equal(new[] { 1, 4 }, Numbers(legacy));
    }

    [Fact]
    public async Task Query_FiltersByCreatedDate()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        // AP-207 打回：仪表盘日期柱状图按创建日期（UTC 日）过滤。
        // 把 OPS-1 的创建时间移到固定历史日期，避免与其他种子数据的日期碰撞。
        var issueId = await TestSeed.IssueIdAsync(context, "OPS", 1);
        var issue = await context.Issues.SingleAsync(item => item.Id == issueId);
        issue.CreatedAtUtc = new DateTime(2020, 1, 15, 8, 30, 0, DateTimeKind.Utc);
        await context.SaveChangesAsync();

        var onDay = await issues.QueryAsync("OPS", memberId, new IssueQuery { CreatedDate = "2020-01-15" }, CancellationToken.None);
        Assert.Equal(new[] { 1 }, Numbers(onDay));

        var otherDay = await issues.QueryAsync("OPS", memberId, new IssueQuery { CreatedDate = "2020-01-16" }, CancellationToken.None);
        Assert.DoesNotContain(1, Numbers(otherDay));
    }

    [Fact]
    public async Task Query_FiltersByCreatedRangeFromTo()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        // AP-207 打回：新增 From / To 创建时间范围过滤器（UTC 日，含首尾两天）。
        var firstId = await TestSeed.IssueIdAsync(context, "OPS", 1);
        var secondId = await TestSeed.IssueIdAsync(context, "OPS", 2);
        var first = await context.Issues.SingleAsync(item => item.Id == firstId);
        first.CreatedAtUtc = new DateTime(2020, 2, 10, 0, 0, 0, DateTimeKind.Utc);
        var second = await context.Issues.SingleAsync(item => item.Id == secondId);
        second.CreatedAtUtc = new DateTime(2020, 2, 12, 23, 59, 0, DateTimeKind.Utc);
        await context.SaveChangesAsync();

        var both = await issues.QueryAsync("OPS", memberId, new IssueQuery { From = "2020-02-10", To = "2020-02-12" }, CancellationToken.None);
        Assert.Contains(1, Numbers(both));
        Assert.Contains(2, Numbers(both));

        var onlyFirstDay = await issues.QueryAsync("OPS", memberId, new IssueQuery { From = "2020-02-10", To = "2020-02-10" }, CancellationToken.None);
        Assert.Equal(new[] { 1 }, Numbers(onlyFirstDay).Where(number => number == 1 || number == 2));

        var fromOnly = await issues.QueryAsync("OPS", memberId, new IssueQuery { From = "2020-02-11" }, CancellationToken.None);
        Assert.DoesNotContain(1, Numbers(fromOnly));
        Assert.Contains(2, Numbers(fromOnly));

        var toOnly = await issues.QueryAsync("OPS", memberId, new IssueQuery { To = "2020-02-11" }, CancellationToken.None);
        Assert.Contains(1, Numbers(toOnly));
        Assert.DoesNotContain(2, Numbers(toOnly));
    }

    [Fact]
    public async Task Query_FiltersByUpdatedRangeOnlyWhenDateTypeIsUpdated()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        // AP-238：OPS-1 创建于 3-01、更新于 3-10；OPS-2 创建于 3-10、更新于 3-12。
        var firstId = await TestSeed.IssueIdAsync(context, "OPS", 1);
        var secondId = await TestSeed.IssueIdAsync(context, "OPS", 2);
        var first = await context.Issues.SingleAsync(item => item.Id == firstId);
        first.CreatedAtUtc = new DateTime(2021, 3, 1, 8, 0, 0, DateTimeKind.Utc);
        first.UpdatedAtUtc = new DateTime(2021, 3, 10, 9, 30, 0, DateTimeKind.Utc);
        var second = await context.Issues.SingleAsync(item => item.Id == secondId);
        second.CreatedAtUtc = new DateTime(2021, 3, 10, 12, 0, 0, DateTimeKind.Utc);
        second.UpdatedAtUtc = new DateTime(2021, 3, 12, 10, 0, 0, DateTimeKind.Utc);
        await context.SaveChangesAsync();

        // 缺省仍按创建时间：只命中 OPS-2。
        var byCreated = await issues.QueryAsync("OPS", memberId, new IssueQuery { From = "2021-03-10", To = "2021-03-10" }, CancellationToken.None);
        Assert.Contains(2, Numbers(byCreated));
        Assert.DoesNotContain(1, Numbers(byCreated));

        // dateType=updated 时按更新时间：只命中 OPS-1。
        var byUpdated = await issues.QueryAsync("OPS", memberId, new IssueQuery { From = "2021-03-10", To = "2021-03-10", DateType = "updated" }, CancellationToken.None);
        Assert.Contains(1, Numbers(byUpdated));
        Assert.DoesNotContain(2, Numbers(byUpdated));

        // 更新时间范围跨两天时两条都命中。
        var updatedRange = await issues.QueryAsync("OPS", memberId, new IssueQuery { From = "2021-03-10", To = "2021-03-12", DateType = "updated" }, CancellationToken.None);
        Assert.Contains(1, Numbers(updatedRange));
        Assert.Contains(2, Numbers(updatedRange));
    }
}
