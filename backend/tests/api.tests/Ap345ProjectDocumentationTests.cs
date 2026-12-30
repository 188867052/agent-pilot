using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

public sealed class Ap345ProjectDocumentationTests
{
    [Fact]
    public async Task DocumentationUrl_SetKeepClear_AndAppearsInDetailAndSummary()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var projects = new ProjectService(context, new ProjectAccessService(context), TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        await projects.CreateAsync(adminId, new CreateProjectRequest("DOC", "文档项目", "描述"), CancellationToken.None);

        var saved = await projects.UpdateAsync("DOC", adminId,
            new UpdateProjectRequest("文档项目", "描述", adminId, null, null, null, "  https://docs.example.com/ap  "), CancellationToken.None);
        Assert.Equal("https://docs.example.com/ap", saved.DocumentationUrl);
        Assert.Equal(saved.DocumentationUrl, (await projects.GetAsync("DOC", adminId, CancellationToken.None)).DocumentationUrl);
        Assert.Equal(saved.DocumentationUrl, Assert.Single(await projects.ListAsync(adminId, CancellationToken.None), item => item.Key == "DOC").DocumentationUrl);

        var untouched = await projects.UpdateAsync("DOC", adminId,
            new UpdateProjectRequest("文档项目", "描述", adminId, false), CancellationToken.None);
        Assert.Equal(saved.DocumentationUrl, untouched.DocumentationUrl);

        var cleared = await projects.UpdateAsync("DOC", adminId,
            new UpdateProjectRequest("文档项目", "描述", adminId, null, null, null, "  "), CancellationToken.None);
        Assert.Null(cleared.DocumentationUrl);
    }

    [Fact]
    public async Task DocumentationUrl_RejectsNonHttpScheme()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var projects = new ProjectService(context, new ProjectAccessService(context), TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var error = await Assert.ThrowsAsync<DomainException>(() => projects.UpdateAsync("DEMO", adminId,
            new UpdateProjectRequest("演示项目", null, null, null, null, null, "javascript:alert(1)"), CancellationToken.None));
        Assert.Contains("HTTP/HTTPS", error.Message);
    }
}
