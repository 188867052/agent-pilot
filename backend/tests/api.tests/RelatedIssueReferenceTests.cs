using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class RelatedIssueReferenceTests
{
    [Fact]
    public async Task List_IncludesIssuesReferencingCurrentKeyInDescriptionOrComments()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var service = new RelatedIssueService(context, access);
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demo1 = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var demo2 = await TestSeed.IssueIdAsync(context, "DEMO", 2);
        var demo3 = await TestSeed.IssueIdAsync(context, "DEMO", 3);

        var issue2 = await context.Issues.FirstAsync(item => item.Id == demo2);
        issue2.Description = "依赖 DEMO-1 的能力，但不匹配 DEMO-10。";
        context.Comments.Add(new Comment
        {
            IssueId = demo3,
            AuthorId = userId,
            Body = "评论里引用了 DEMO-1。",
            CreatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        var result = await service.ListAsync(demo1, userId, 1, 20, CancellationToken.None);
        Assert.True(result.Total >= 2);
        Assert.Contains(result.Items, item => item.Key == "DEMO-2" && item.IsReference);
        Assert.Contains(result.Items, item => item.Key == "DEMO-3" && item.IsReference);
    }
}
