using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

/// <summary>AP-264：项目默认 release 环境（项目设置里可配置，全局设置项目总览展示）。</summary>
public sealed class ProjectReleaseEnvironmentTests
{
    [Fact]
    public async Task DefaultReleaseEnvironment_SetKeepClear_AndAppearsInDetailAndSummary()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var created = await projects.CreateAsync(adminId, new CreateProjectRequest("ENV", "环境项目", "描述"), CancellationToken.None);
        Assert.Null(created.DefaultReleaseEnvironment);

        // 设置（去首尾空白后保存），详情与列表摘要都能读到。
        var saved = await projects.UpdateAsync("ENV", adminId,
            new UpdateProjectRequest("环境项目", "描述", adminId, null, null, "  测试环境  "), CancellationToken.None);
        Assert.Equal("测试环境", saved.DefaultReleaseEnvironment);
        Assert.Equal("测试环境", (await projects.GetAsync("ENV", adminId, CancellationToken.None)).DefaultReleaseEnvironment);
        var summaries = await projects.ListAsync(adminId, CancellationToken.None);
        Assert.Equal("测试环境", Assert.Single(summaries, item => item.Key == "ENV").DefaultReleaseEnvironment);

        // 本次请求未携带该字段（null）：保持原值，不被其他设置的保存（如自动执行开关）清掉。
        var untouched = await projects.UpdateAsync("ENV", adminId,
            new UpdateProjectRequest("环境项目", "描述", adminId, false), CancellationToken.None);
        Assert.Equal("测试环境", untouched.DefaultReleaseEnvironment);
        Assert.False(untouched.AutoMergeAndDeploy);

        // 空字符串：显式清空。
        var cleared = await projects.UpdateAsync("ENV", adminId,
            new UpdateProjectRequest("环境项目", "描述", adminId, null, null, "   "), CancellationToken.None);
        Assert.Null(cleared.DefaultReleaseEnvironment);
    }

    [Fact]
    public async Task DefaultReleaseEnvironment_TooLong_IsRejected()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var error = await Assert.ThrowsAsync<DomainException>(() => projects.UpdateAsync("DEMO", adminId,
            new UpdateProjectRequest("演示项目", null, null, null, null, new string('环', 65)), CancellationToken.None));
        Assert.Contains("64", error.Message);
    }
}
