using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>TANKBATTLE-30: 项目标识支持管理员重命名，issue key 跟随变化。</summary>
public sealed class ProjectKeyRenameTests
{
    [Fact]
    public async Task Rename_UpdatesProjectKey_AndIssueKeysFollow()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var mapper = TestDatabase.CreateMapper();
        var projects = new ProjectService(context, access, mapper);
        var issues = new IssueService(context, access, mapper);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await context.Issues
            .Where(issue => issue.Project!.Key == "DEMO")
            .Select(issue => issue.Id)
            .FirstAsync();

        var before = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        Assert.StartsWith("DEMO-", before.Key);
        var number = before.Key["DEMO-".Length..];

        var renamed = await projects.UpdateAsync(
            "DEMO", adminId, new UpdateProjectRequest("演示项目", null, null, null, "demx"), CancellationToken.None);
        Assert.Equal("DEMX", renamed.Key);

        var after = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        Assert.Equal($"DEMX-{number}", after.Key);
        Assert.Equal("DEMX", after.ProjectKey);

        // 旧 key 不再可解析，新 key 直接可用。
        var missing = await Assert.ThrowsAsync<DomainException>(() =>
            issues.GetByKeyAsync(before.Key, adminId, CancellationToken.None));
        Assert.Equal(404, missing.StatusCode);
        var byNewKey = await issues.GetByKeyAsync(after.Key, adminId, CancellationToken.None);
        Assert.Equal(issueId, byNewKey.Id);
    }

    [Fact]
    public async Task Rename_RejectsDuplicateOrInvalidKey()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var duplicate = await Assert.ThrowsAsync<DomainException>(() =>
            projects.UpdateAsync("DEMO", adminId, new UpdateProjectRequest("演示项目", null, null, null, "sso"), CancellationToken.None));
        Assert.Equal(409, duplicate.StatusCode);

        await Assert.ThrowsAsync<DomainException>(() =>
            projects.UpdateAsync("DEMO", adminId, new UpdateProjectRequest("演示项目", null, null, null, "1BAD"), CancellationToken.None));

        // 不传 key 时保持原标识，不会被清空。
        var untouched = await projects.UpdateAsync(
            "DEMO", adminId, new UpdateProjectRequest("演示项目", null, null, null), CancellationToken.None);
        Assert.Equal("DEMO", untouched.Key);
    }
}
