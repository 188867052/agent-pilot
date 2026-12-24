using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

public sealed class ProjectAutoMergeTests
{
    [Fact]
    public async Task AutoMergeAndDeploy_DefaultsTrue_AndPersistsToggle()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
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
    public async Task CreateIssue_AutoExecuteFollowsProjectSetting_AP177()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var todoId = await TestSeed.ColumnIdAsync(context, "DEMO", "To Do");

        var project = await projects.GetAsync("DEMO", adminId, CancellationToken.None);
        await projects.UpdateAsync("DEMO", adminId,
            new UpdateProjectRequest(project.Name, project.Description, project.Lead?.Id, false), CancellationToken.None);

        // 未显式传 autoExecute：跟随项目配置（已关闭自动 merge 并部署）。
        var fallback = await issues.CreateAsync("DEMO", adminId, new CreateIssueRequest(
            "AP-177 项目关闭自动执行时新建问题默认不自动执行",
            null,
            IssueType.Task,
            IssuePriority.Medium,
            todoId,
            null,
            null,
            null,
            null,
            null), CancellationToken.None);
        Assert.False(fallback.AutoExecute);

        // 显式传 true 时仍按请求值创建。
        var explicitOn = await issues.CreateAsync("DEMO", adminId, new CreateIssueRequest(
            "AP-177 显式开启自动执行",
            null,
            IssueType.Task,
            IssuePriority.Medium,
            todoId,
            null,
            null,
            null,
            null,
            true), CancellationToken.None);
        Assert.True(explicitOn.AutoExecute);

        // 项目恢复自动执行后，未显式指定时跟随为 true。
        await projects.UpdateAsync("DEMO", adminId,
            new UpdateProjectRequest(project.Name, project.Description, project.Lead?.Id, true), CancellationToken.None);
        var enabled = await issues.CreateAsync("DEMO", adminId, new CreateIssueRequest(
            "AP-177 项目开启自动执行时新建问题默认自动执行",
            null,
            IssueType.Task,
            IssuePriority.Medium,
            todoId,
            null,
            null,
            null,
            null,
            null), CancellationToken.None);
        Assert.True(enabled.AutoExecute);
    }

    [Fact]
    public async Task Reorder_PersistsProjectCardOrder_AP64()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var before = await projects.ListAsync(adminId, CancellationToken.None);
        var reversed = before.Select(item => item.Id).Reverse().ToList();
        var after = await projects.ReorderAsync(adminId, new ReorderProjectsRequest(reversed), CancellationToken.None);
        Assert.Equal(reversed, after.Select(item => item.Id).ToList());

        var reloaded = await projects.ListAsync(adminId, CancellationToken.None);
        Assert.Equal(reversed, reloaded.Select(item => item.Id).ToList());
    }
}
