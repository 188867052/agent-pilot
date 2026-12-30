using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>评论删除权限：严格限定作者本人，管理员也不能删除他人的评论。</summary>
public sealed class CommentServiceTests
{
    [Fact]
    public async Task MarkAgentRead_IsIdempotent_AndExcludesOwnComments()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var comments = new CommentService(context, new ProjectAccessService(context), TestDatabase.CreateMapper());
        var authorId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var agentUserId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var issueId = await context.Issues.Select(issue => issue.Id).FirstAsync();
        var now = DateTime.UtcNow;
        context.Comments.AddRange(
            new Comment { IssueId = issueId, AuthorId = authorId, Body = "管理员评论", CreatedAtUtc = now },
            new Comment { IssueId = issueId, AuthorId = agentUserId, Body = "Agent 自己的评论", CreatedAtUtc = now });
        await context.SaveChangesAsync();

        await comments.MarkAgentReadAsync(issueId, agentUserId, "WorkBuddy-1252", CancellationToken.None);
        var firstReadAt = (await context.AgentCommentReads.SingleAsync()).ReadAtUtc;
        await comments.MarkAgentReadAsync(issueId, agentUserId, "WorkBuddy-1252", CancellationToken.None);

        var receipt = Assert.Single(await context.AgentCommentReads.ToListAsync());
        Assert.Equal("WorkBuddy-1252", receipt.AgentName);
        Assert.Equal(firstReadAt, receipt.ReadAtUtc);
        var list = await comments.ListAsync(issueId, agentUserId, CancellationToken.None);
        Assert.Contains(list, comment => comment.Author.Id == authorId && comment.AgentReads.Count == 1);
        Assert.Contains(list, comment => comment.Author.Id == agentUserId && comment.AgentReads.Count == 0);
    }

    [Fact]
    public async Task Delete_AllowsAuthor_AndForbidsAdminOnOthersComment()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());

        var authorId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);   // 评论作者（项目 Admin）
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);  // 另一位管理员
        var issueId = await context.Issues.Select(i => i.Id).FirstAsync();

        var comment = new Comment
        {
            IssueId = issueId,
            AuthorId = authorId,
            Body = "他人的评论",
            CreatedAtUtc = DateTime.UtcNow
        };
        context.Comments.Add(comment);
        await context.SaveChangesAsync();

        // 管理员删除他人评论 -> 403
        var others = await Assert.ThrowsAsync<DomainException>(() =>
            comments.DeleteAsync(comment.Id, adminId, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, others.StatusCode);
        Assert.True(await context.Comments.AnyAsync(c => c.Id == comment.Id));

        // 作者本人删除 -> 成功
        await comments.DeleteAsync(comment.Id, authorId, CancellationToken.None);
        Assert.False(await context.Comments.AnyAsync(c => c.Id == comment.Id));
    }
}
