using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-227：相关工单对称关联、删除、候选搜索与问题删除级联清理。</summary>
public sealed class RelatedIssueServiceTests
{
    private static (RelatedIssueService Service, ProjectAccessService Access) Create(AppDbContext context)
    {
        var access = new ProjectAccessService(context);
        return (new RelatedIssueService(context, access), access);
    }

    [Fact]
    public async Task Add_CreatesSymmetricLinks_ListShowsBothSides_RemoveDeletesBoth()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var (service, _) = Create(context);
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demoId = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var opsId = await TestSeed.IssueIdAsync(context, "OPS", 1);

        var added = await service.AddAsync(demoId, userId, opsId, CancellationToken.None);
        Assert.Equal("OPS-1", added.Key);
        Assert.Equal(2, await context.IssueLinks.CountAsync());

        var demoList = await service.ListAsync(demoId, userId, 1, 5, CancellationToken.None);
        Assert.Equal(1, demoList.Total);
        Assert.Equal("OPS-1", demoList.Items[0].Key);

        var opsList = await service.ListAsync(opsId, userId, 1, 5, CancellationToken.None);
        Assert.Equal(1, opsList.Total);
        Assert.Equal("DEMO-1", opsList.Items[0].Key);

        // 重复添加永远幂等，不会产生重复行。
        await service.AddAsync(demoId, userId, opsId, CancellationToken.None);
        Assert.Equal(2, await context.IssueLinks.CountAsync());

        await service.RemoveAsync(opsId, demoId, userId, CancellationToken.None);
        Assert.Equal(0, await context.IssueLinks.CountAsync());
        Assert.Equal(0, (await service.ListAsync(demoId, userId, 1, 5, CancellationToken.None)).Total);
    }

    [Fact]
    public async Task Add_SelfLink_ThrowsBadRequest()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var (service, _) = Create(context);
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 1);

        var error = await Assert.ThrowsAsync<DomainException>(() =>
            service.AddAsync(issueId, userId, issueId, CancellationToken.None));
        Assert.Equal(StatusCodes.Status400BadRequest, error.StatusCode);
        Assert.Equal(0, await context.IssueLinks.CountAsync());
    }

    [Fact]
    public async Task List_Paginates_AndCandidatesSearchByKeyAndTitle_ExcludeSelfAndExistingLinks()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var (service, _) = Create(context);
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demo1 = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var demo2 = await TestSeed.IssueIdAsync(context, "DEMO", 2);
        var demo3 = await TestSeed.IssueIdAsync(context, "DEMO", 3);
        var ops1 = await TestSeed.IssueIdAsync(context, "OPS", 1);

        await service.AddAsync(demo1, userId, demo2, CancellationToken.None);
        await service.AddAsync(demo1, userId, demo3, CancellationToken.None);
        await service.AddAsync(demo1, userId, ops1, CancellationToken.None);

        var firstPage = await service.ListAsync(demo1, userId, 1, 2, CancellationToken.None);
        Assert.Equal(3, firstPage.Total);
        Assert.Equal(2, firstPage.TotalPages);
        Assert.Equal(2, firstPage.Items.Count);
        var secondPage = await service.ListAsync(demo1, userId, 2, 2, CancellationToken.None);
        Assert.Single(secondPage.Items);

        var byKey = await service.SearchCandidatesAsync(demo1, userId, "OPS-1", 1, 10, CancellationToken.None);
        Assert.DoesNotContain(byKey.Items, item => item.Id == ops1); // 已关联的排除
        var byTitle = await service.SearchCandidatesAsync(demo1, userId, "项目", 1, 10, CancellationToken.None);
        Assert.DoesNotContain(byTitle.Items, item => item.Id == demo1);
        Assert.DoesNotContain(byTitle.Items, item => item.Id == demo2);
    }

    [Fact]
    public async Task DeleteIssueCascade_RemovesIncomingAndOutgoingLinks()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var (service, access) = Create(context);
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demo1 = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var ops1 = await TestSeed.IssueIdAsync(context, "OPS", 1);

        await service.AddAsync(demo1, userId, ops1, CancellationToken.None);
        Assert.Equal(2, await context.IssueLinks.CountAsync());
        await access.DeleteIssueCascadeAsync(ops1, CancellationToken.None);
        Assert.Equal(0, await context.IssueLinks.CountAsync());
    }
}
