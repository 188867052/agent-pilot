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

    /// <summary>AP-360：Dependency 单向存储（只写 依赖方→被依赖方 一行），列表按方向区分 Outgoing / Incoming。</summary>
    [Fact]
    public async Task Add_Dependency_StoresSingleDirectedLink_ListShowsOutgoingAndIncoming()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var (service, _) = Create(context);
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demo1 = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var ops1 = await TestSeed.IssueIdAsync(context, "OPS", 1);

        var added = await service.AddAsync(demo1, userId, ops1, CancellationToken.None, "依赖");
        Assert.Equal("Dependency", added.LinkType);
        Assert.Equal(RelatedIssueService.LinkDirectionOutgoing, added.LinkDirection);

        var links = await context.IssueLinks.AsNoTracking().ToListAsync();
        var link = Assert.Single(links);
        Assert.Equal(demo1, link.IssueId);
        Assert.Equal(ops1, link.RelatedIssueId);
        Assert.Equal("Dependency", link.LinkType);

        // 本工单依赖谁：DEMO-1 视角 Outgoing，指向 OPS-1。
        var demoList = await service.ListAsync(demo1, userId, 1, 5, CancellationToken.None);
        var demoItem = Assert.Single(demoList.Items);
        Assert.Equal("OPS-1", demoItem.Key);
        Assert.Equal("Dependency", demoItem.LinkType);
        Assert.Equal(RelatedIssueService.LinkDirectionOutgoing, demoItem.LinkDirection);

        // 谁依赖本工单：OPS-1 视角 Incoming，指向 DEMO-1。
        var opsList = await service.ListAsync(ops1, userId, 1, 5, CancellationToken.None);
        var opsItem = Assert.Single(opsList.Items);
        Assert.Equal("DEMO-1", opsItem.Key);
        Assert.Equal("Dependency", opsItem.LinkType);
        Assert.Equal(RelatedIssueService.LinkDirectionIncoming, opsItem.LinkDirection);

        // 重复添加幂等，不产生第二行。
        await service.AddAsync(demo1, userId, ops1, CancellationToken.None, "Dependency");
        Assert.Equal(1, await context.IssueLinks.CountAsync());

        // 反向再建依赖 → 400 相互依赖，方向保持原样。
        var conflict = await Assert.ThrowsAsync<DomainException>(() =>
            service.AddAsync(ops1, userId, demo1, CancellationToken.None, "Dependency"));
        Assert.Equal(StatusCodes.Status400BadRequest, conflict.StatusCode);
        Assert.Equal(1, await context.IssueLinks.CountAsync());

        // AP-381：项目 Admin 仍可从被依赖方撤掉依赖；普通成员只能由依赖发起方删除。
        await service.RemoveAsync(ops1, demo1, userId, CancellationToken.None);
        Assert.Equal(0, await context.IssueLinks.CountAsync());
        Assert.Equal(0, (await service.ListAsync(demo1, userId, 1, 5, CancellationToken.None)).Total);
    }

    /// <summary>AP-381：Dependency 删除侧权限与写入侧对称；非 Admin 被依赖方不能删除他人依赖。</summary>
    [Fact]
    public async Task Remove_Dependency_OnlyInitiatorOrProjectAdmin_CanDelete()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var (service, _) = Create(context);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var kaiId = await TestSeed.UserIdAsync(context, TestSeed.KaiEmail); // DEMO / OPS 均为 Member
        var demo1 = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var ops1 = await TestSeed.IssueIdAsync(context, "OPS", 1);

        await service.AddAsync(demo1, kaiId, ops1, CancellationToken.None, "Dependency");
        Assert.Equal(1, await context.IssueLinks.CountAsync());

        // 被依赖方 OPS-1 的普通成员不能删除 DEMO-1 → OPS-1 的依赖。
        var forbidden = await Assert.ThrowsAsync<DomainException>(() =>
            service.RemoveAsync(ops1, demo1, kaiId, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, forbidden.StatusCode);
        Assert.Equal(1, await context.IssueLinks.CountAsync());

        // 依赖发起方 DEMO-1 的普通成员可以删除自己的依赖。
        await service.RemoveAsync(demo1, ops1, kaiId, CancellationToken.None);
        Assert.Equal(0, await context.IssueLinks.CountAsync());

        // 项目 Admin 可从被依赖方删除（跨项目成员在发起方项目为 Admin 时）。
        await service.AddAsync(demo1, kaiId, ops1, CancellationToken.None, "Dependency");
        await service.RemoveAsync(ops1, demo1, adminId, CancellationToken.None);
        Assert.Equal(0, await context.IssueLinks.CountAsync());
    }

    /// <summary>AP-360：Dependency 与 Related 互斥；同方向 Related 双写升级为 Dependency 单行。</summary>
    [Fact]
    public async Task Add_Dependency_UpgradesRelatedPair_AndRejectsRelatedOnDependency()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var (service, _) = Create(context);
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var demo1 = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var ops1 = await TestSeed.IssueIdAsync(context, "OPS", 1);

        await service.AddAsync(demo1, userId, ops1, CancellationToken.None);
        Assert.Equal(2, await context.IssueLinks.CountAsync());

        // 同方向（DEMO-1 关联 OPS-1）改为依赖：A→B 行升级 Dependency，B→A 对称行移除。
        await service.AddAsync(demo1, userId, ops1, CancellationToken.None, "Dependency");
        var link = Assert.Single(await context.IssueLinks.AsNoTracking().ToListAsync());
        Assert.Equal(demo1, link.IssueId);
        Assert.Equal(ops1, link.RelatedIssueId);
        Assert.Equal("Dependency", link.LinkType);

        var reverseList = await service.ListAsync(ops1, userId, 1, 5, CancellationToken.None);
        var reverseItem = Assert.Single(reverseList.Items);
        Assert.Equal("DEMO-1", reverseItem.Key);
        Assert.Equal(RelatedIssueService.LinkDirectionIncoming, reverseItem.LinkDirection);

        // 已存在依赖关系时不能再添加「相关」，需先删除依赖。
        var conflict = await Assert.ThrowsAsync<DomainException>(() =>
            service.AddAsync(ops1, userId, demo1, CancellationToken.None, "Related"));
        Assert.Equal(StatusCodes.Status400BadRequest, conflict.StatusCode);

        // 候选搜索排除两个方向已有关系的工单。
        var candidates = await service.SearchCandidatesAsync(demo1, userId, "OPS-1", 1, 10, CancellationToken.None);
        Assert.DoesNotContain(candidates.Items, item => item.Id == ops1);
    }
}
