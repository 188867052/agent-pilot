using JiraLite.Api.Contracts;
using JiraLite.Api.Data;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Models;
using JiraLite.Api.Services;

namespace JiraLite.Api.Tests;

public sealed class ProjectAutoMergeTests
{
    [Fact]
    public async Task AutoMergeAndDeploy_DefaultsTrue_AndPersistsToggle()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper(), TestDatabase.CreateHttpClientFactory());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var created = await projects.CreateAsync(adminId, new CreateProjectRequest("AUTO", "自动执行项目", "描述"), CancellationToken.None);
        Assert.True(created.AutoMergeAndDeploy);

        var detail = await projects.GetAsync("AUTO", adminId, CancellationToken.None);
        Assert.True(detail.AutoMergeAndDeploy);

        var updated = await projects.UpdateAsync("AUTO", adminId,
            new UpdateProjectRequest("自动执行项目", "描述", adminId, false), CancellationToken.None);
        Assert.False(updated.AutoMergeAndDeploy);

        var summaries = await projects.ListAsync(adminId, CancellationToken.None);
        Assert.False(Assert.Single(summaries, item => item.Key == "AUTO").AutoMergeAndDeploy);

        var existing = Assert.Single(summaries, item => item.Key == "AP");
        Assert.True(existing.AutoMergeAndDeploy);
    }

    [Fact]
    public async Task Reorder_PersistsProjectCardOrder_AP64()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper(), TestDatabase.CreateHttpClientFactory());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var before = await projects.ListAsync(adminId, CancellationToken.None);
        var reversed = before.Select(item => item.Id).Reverse().ToList();
        var after = await projects.ReorderAsync(adminId, new ReorderProjectsRequest(reversed), CancellationToken.None);
        Assert.Equal(reversed, after.Select(item => item.Id).ToList());

        var reloaded = await projects.ListAsync(adminId, CancellationToken.None);
        Assert.Equal(reversed, reloaded.Select(item => item.Id).ToList());
    }
}
