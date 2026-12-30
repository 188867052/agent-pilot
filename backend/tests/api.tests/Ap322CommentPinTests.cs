using AgentPilot.Api.Contracts;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-322：评论置顶排序与管理员权限。</summary>
public sealed class Ap322CommentPinTests
{
    [Fact]
    public async Task Pin_AdminOnly_AndPinnedCommentsComeFirst()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.LeoEmail);
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        await projects.CreateAsync(adminId, new CreateProjectRequest("A322", "AP322 项目", "描述"), CancellationToken.None);
        var projectId = await TestSeed.ProjectIdAsync(context, "A322");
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
            "A322", adminId,
            new CreateIssueRequest("评论置顶测试", null, null, null, todoCol, null, null, null, null, null),
            CancellationToken.None);

        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var first = await comments.AddAsync(issue.Id, adminId, new AddCommentRequest("最早评论"), CancellationToken.None);
        var second = await comments.AddAsync(issue.Id, adminId, new AddCommentRequest("较新评论"), CancellationToken.None);

        // 普通成员不能置顶。
        var forbidden = await Assert.ThrowsAsync<DomainException>(() =>
            comments.SetPinnedAsync(first.Id, memberId, true, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, forbidden.StatusCode);

        // 管理员置顶后，排序置顶优先且返回置顶元数据。
        var pinned = await comments.SetPinnedAsync(first.Id, adminId, true, CancellationToken.None);
        Assert.True(pinned.IsPinned);
        Assert.NotNull(pinned.PinnedAtUtc);

        var list = await comments.ListAsync(issue.Id, adminId, CancellationToken.None);
        Assert.Equal(first.Id, list[0].Id);
        Assert.True(list[0].IsPinned);
        Assert.Equal(second.Id, list[1].Id);
        Assert.False(list[1].IsPinned);

        // 取消置顶后恢复时间顺序。
        var unpinned = await comments.SetPinnedAsync(first.Id, adminId, false, CancellationToken.None);
        Assert.False(unpinned.IsPinned);
        Assert.Null(unpinned.PinnedAtUtc);
        var restored = await comments.ListAsync(issue.Id, adminId, CancellationToken.None);
        Assert.Equal(first.Id, restored[0].Id);
    }
}
