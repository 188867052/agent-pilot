using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-345：每个工单可有自己的需求/总结文档链接，在工单详情页直接编辑。</summary>
public sealed class Ap345IssueDocumentationTests
{
    private static async Task<int> SetupAsync(AppDbContext context)
    {
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        await projects.CreateAsync(adminId, new CreateProjectRequest("A345", "工单文档项目", "描述"), CancellationToken.None);
        return adminId;
    }

    [Fact]
    public async Task DocumentationUrl_SetKeepClear_AndAppearsInDetailAndSummary()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await SetupAsync(context);
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var todoCol = await context.BoardColumns.AsNoTracking()
            .Where(column => column.Project!.Key == "A345" && column.Category == ColumnCategory.Todo)
            .Select(column => column.Id)
            .FirstAsync();

        var created = await issues.CreateAsync("A345", adminId,
            new CreateIssueRequest("文档链接测试", null, null, null, todoCol, null, null, null, null, null,
                "  https://docs.example.com/issue-1  "), CancellationToken.None);
        Assert.Equal("https://docs.example.com/issue-1", created.DocumentationUrl);

        // 其他字段编辑未携带 documentationUrl 时保持不变。
        var untouched = await issues.UpdateAsync(created.Id, adminId,
            new UpdateIssueRequest("文档链接测试-已改名", null, null, null, null, null, null, null, null, null),
            CancellationToken.None);
        Assert.Equal(created.DocumentationUrl, untouched.DocumentationUrl);

        // 显式空字符串清空链接，并写入变更历史。
        var cleared = await issues.UpdateAsync(created.Id, adminId,
            new UpdateIssueRequest(null, null, null, null, null, null, null, null, null, null, null, "  "),
            CancellationToken.None);
        Assert.Null(cleared.DocumentationUrl);
        Assert.True(await context.IssueHistories.AsNoTracking()
            .AnyAsync(item => item.IssueId == created.Id && item.Field == "documentationUrl"));

        var list = await issues.QueryAsync("A345", adminId, new IssueQuery(), CancellationToken.None);
        Assert.Null(Assert.Single(list).DocumentationUrl);
    }

    [Fact]
    public async Task RequirementDocument_DefaultsEmpty_InlineEdit_KeepClear_AndHistory()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await SetupAsync(context);
        var issues = new IssueService(context, new ProjectAccessService(context), TestDatabase.CreateMapper());
        var todoCol = await context.BoardColumns.AsNoTracking()
            .Where(column => column.Project!.Key == "A345" && column.Category == ColumnCategory.Todo)
            .Select(column => column.Id)
            .FirstAsync();

        var created = await issues.CreateAsync("A345", adminId,
            new CreateIssueRequest("需求文档测试", null, null, null, todoCol, null, null, null, null, null),
            CancellationToken.None);
        Assert.Null(created.RequirementDocument);

        var edited = await issues.UpdateAsync(created.Id, adminId,
            new UpdateIssueRequest(null, null, null, null, null, null, null, null, null, null, null, null, "  需求文档正文  "),
            CancellationToken.None);
        Assert.Equal("需求文档正文", edited.RequirementDocument);

        var untouched = await issues.UpdateAsync(created.Id, adminId,
            new UpdateIssueRequest("需求文档测试-改名", null, null, null, null, null, null, null, null, null),
            CancellationToken.None);
        Assert.Equal("需求文档正文", untouched.RequirementDocument);

        var cleared = await issues.UpdateAsync(created.Id, adminId,
            new UpdateIssueRequest(null, null, null, null, null, null, null, null, null, null, null, null, "  "),
            CancellationToken.None);
        Assert.Null(cleared.RequirementDocument);
        Assert.True(await context.IssueHistories.AsNoTracking()
            .AnyAsync(item => item.IssueId == created.Id && item.Field == "requirementDocument"));
        var list = await issues.QueryAsync("A345", adminId, new IssueQuery(), CancellationToken.None);
        Assert.Null(Assert.Single(list).RequirementDocument);
    }

    [Fact]
    public async Task DocumentationUrl_RejectsNonHttpScheme()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await SetupAsync(context);
        var issues = new IssueService(context, new ProjectAccessService(context), TestDatabase.CreateMapper());
        var todoCol = await context.BoardColumns.AsNoTracking()
            .Where(column => column.Project!.Key == "A345" && column.Category == ColumnCategory.Todo)
            .Select(column => column.Id)
            .FirstAsync();
        var created = await issues.CreateAsync("A345", adminId,
            new CreateIssueRequest("非法协议测试", null, null, null, todoCol, null, null, null, null, null),
            CancellationToken.None);

        var error = await Assert.ThrowsAsync<DomainException>(() => issues.UpdateAsync(created.Id, adminId,
            new UpdateIssueRequest(null, null, null, null, null, null, null, null, null, null, null,
                "javascript:alert(1)"), CancellationToken.None));
        Assert.Contains("HTTP/HTTPS", error.Message);
    }
}
