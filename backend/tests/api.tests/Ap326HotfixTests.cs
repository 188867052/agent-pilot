using AgentPilot.Api.Contracts;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-326：详情页 hotfix 开关权限、字段历史与详情回传。</summary>
public sealed class Ap326HotfixTests
{
    [Fact]
    public async Task SetHotfix_AdminOnly_RecordsHistoryAndReturnsInDetail()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.LeoEmail);
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        await projects.CreateAsync(adminId, new CreateProjectRequest("A326", "AP326 项目", "描述"), CancellationToken.None);
        var projectId = await TestSeed.ProjectIdAsync(context, "A326");
        context.ProjectMembers.Add(new ProjectMember
        {
            ProjectId = projectId,
            UserId = memberId,
            Role = ProjectRole.Member,
            JoinedAtUtc = DateTime.UtcNow
        });
        var todoCol = await context.BoardColumns.AsNoTracking()
            .Where(c => c.ProjectId == projectId && c.Category == ColumnCategory.Todo)
            .Select(c => c.Id).FirstAsync();
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var issue = await issues.CreateAsync(
            "A326", adminId,
            new CreateIssueRequest("hotfix 开关测试", null, null, null, todoCol, null, null, null, null, null),
            CancellationToken.None);
        Assert.False(issue.IsHotfix);

        // 普通成员无权限设置 hotfix。
        var forbidden = await Assert.ThrowsAsync<DomainException>(() =>
            issues.SetHotfixAsync(issue.Id, memberId, true, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, forbidden.StatusCode);

        // 管理员开启 hotfix：详情返回 isHotfix，并写入字段历史。
        var updated = await issues.SetHotfixAsync(issue.Id, adminId, true, CancellationToken.None);
        Assert.True(updated.IsHotfix);
        Assert.True(await context.Issues.Where(i => i.Id == issue.Id).Select(i => i.IsHotfix).SingleAsync());
        var history = await context.IssueHistories.AsNoTracking()
            .Where(h => h.IssueId == issue.Id && h.Field == "isHotfix")
            .SingleAsync();
        Assert.Equal("Hotfix", history.FieldLabel);
        Assert.Equal("否", history.OldValue);
        Assert.Equal("是", history.NewValue);

        var list = await issues.QueryAsync("A326", adminId, new IssueQuery(), CancellationToken.None);
        Assert.True(Assert.Single(list).IsHotfix);

        // 取消 hotfix 同样记录历史。
        var cleared = await issues.SetHotfixAsync(issue.Id, adminId, false, CancellationToken.None);
        Assert.False(cleared.IsHotfix);
        Assert.Equal(2, await context.IssueHistories.CountAsync(h => h.IssueId == issue.Id && h.Field == "isHotfix"));
    }
}
