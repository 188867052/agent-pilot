using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-321：评论 Markdown 表格渲染与相关工单「依赖」类型。</summary>
public sealed class Ap321MarkdownAndLinkTypeTests
{
    [Fact]
    public void SanitizeComment_ConvertsMarkdownTableToHtmlAndKeepsXssOut()
    {
        var md = "| 项目 | 优化前 | 优化后 |\n|---|---:|---:|\n| SP 耗时 | 660.2 ms | **575.4 ms** |\n| CPU | `2232.6` ms | 1772.0 ms |";
        var html = RichTextSanitizer.SanitizeComment(md);
        Assert.Contains("<table><thead><tr><th>项目</th>", html);
        Assert.Contains("<td><strong>575.4 ms</strong></td>", html);
        Assert.Contains("<td><code>2232.6</code> ms</td>", html);

        var unsafeMd = "| a | b |\n|---|---|\n| <script>alert(1)</script> | <img src=x onerror=alert(1)> |";
        var safe = RichTextSanitizer.SanitizeComment(unsafeMd);
        Assert.DoesNotContain("<script", safe, StringComparison.OrdinalIgnoreCase);
        Assert.DoesNotContain("<img", safe, StringComparison.OrdinalIgnoreCase);
        Assert.Contains("&lt;img src=x onerror=alert(1)&gt;", safe);
        Assert.Contains("<table>", safe);

        // 既有纯文本三行格式不变。
        var plain = "- PR：https://example.com\n- 部署：ok\n- 线上校验：ok";
        Assert.Equal(plain, RichTextSanitizer.SanitizeComment(plain));
    }

    [Fact]
    public async Task AddRelated_SupportsDependencyLinkType()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        await projects.CreateAsync(adminId, new CreateProjectRequest("A321", "AP321 项目", "描述"), CancellationToken.None);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var projectId = await TestSeed.ProjectIdAsync(context, "A321");
        var todoCol = await context.BoardColumns.AsNoTracking()
            .Where(c => c.ProjectId == projectId && c.Category == ColumnCategory.Todo)
            .Select(c => c.Id).FirstAsync();
        var a = await issues.CreateAsync("A321", adminId, new CreateIssueRequest("主工单", null, null, null, todoCol, null, null, null, null, null), CancellationToken.None);
        var b = await issues.CreateAsync("A321", adminId, new CreateIssueRequest("依赖工单", null, null, null, todoCol, null, null, null, null, null), CancellationToken.None);

        var service = new RelatedIssueService(context, access);
        var added = await service.AddAsync(a.Id, adminId, b.Id, CancellationToken.None, "依赖");
        Assert.Equal("Dependency", added.LinkType);

        var list = await service.ListAsync(a.Id, adminId, 1, 20, CancellationToken.None);
        var item = Assert.Single(list.Items);
        Assert.Equal("Dependency", item.LinkType);
        // AP-360：依赖单向存储，A 的列表里 B 是「本工单依赖」（Outgoing）。
        Assert.Equal(RelatedIssueService.LinkDirectionOutgoing, item.LinkDirection);

        await Assert.ThrowsAsync<DomainException>(() =>
            service.AddAsync(a.Id, adminId, b.Id + 1, CancellationToken.None, "无效类型"));
    }
}
