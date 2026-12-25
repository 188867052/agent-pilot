using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class IssueHistoryTests
{
    [Fact]
    public async Task Update_RecordsOnlyChangedFields_AsHistory()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "OPS", 4); // Story / High / Done

        var before = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        var changed = await issues.UpdateAsync(issueId, adminId, new UpdateIssueRequest(
            before.Title,
            before.Description,
            before.Type,
            IssuePriority.Lowest, // 唯一变更：优先级
            before.Column.Id,
            before.SprintId,
            before.Assignee?.Id,
            before.StoryPoints,
            before.DueDate,
            before.AutoExecute), CancellationToken.None);

        Assert.Equal(IssuePriority.Lowest, changed.Priority);

        var history = await context.IssueHistories
            .AsNoTracking()
            .Where(item => item.IssueId == issueId)
            .ToListAsync();

        var priorityChange = Assert.Single(history, item => item.Field == "priority");
        Assert.Equal("优先级", priorityChange.FieldLabel);
        Assert.Equal("High", priorityChange.OldValue);
        Assert.Equal("Lowest", priorityChange.NewValue);
        Assert.Equal(adminId, priorityChange.ActorId);
        Assert.DoesNotContain(history, item => item.Field == "title"); // 未变的字段不记历史
    }

    [Fact]
    public async Task Update_StatusChange_RecordsFriendlyColumnNames()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "OPS", 3); // To Do
        var inProgressId = await TestSeed.ColumnIdAsync(context, "OPS", "In Progress");

        var before = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        await issues.UpdateAsync(issueId, adminId, new UpdateIssueRequest(
            before.Title, before.Description, before.Type, before.Priority,
            inProgressId, before.SprintId, before.Assignee?.Id,
            before.StoryPoints, before.DueDate, before.AutoExecute), CancellationToken.None);

        var columnChange = await context.IssueHistories.AsNoTracking()
            .SingleAsync(item => item.IssueId == issueId && item.Field == "columnId");
        Assert.Equal("To Do", columnChange.OldValue);
        Assert.Equal("In Progress", columnChange.NewValue);
    }

    [Fact]
    public async Task ListHistory_PaginatesNewestFirst()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "OPS", 5);

        // 连续三次改动标题，产生三条历史。
        for (var index = 1; index <= 3; index++)
        {
            var current = await issues.GetAsync(issueId, adminId, CancellationToken.None);
            await issues.UpdateAsync(issueId, adminId, new UpdateIssueRequest(
                $"标题 {index}", current.Description, current.Type, current.Priority,
                current.Column.Id, current.SprintId, current.Assignee?.Id,
                current.StoryPoints, current.DueDate, current.AutoExecute), CancellationToken.None);
        }

        var firstPage = await issues.ListHistoryAsync(issueId, adminId, 1, 2, CancellationToken.None);
        Assert.Equal(3, firstPage.Total);
        Assert.Equal(2, firstPage.TotalPages);
        Assert.Equal(2, firstPage.Items.Count);
        Assert.Equal("标题 3", firstPage.Items[0].NewValue); // 最新在前
        Assert.Equal("标题 2", firstPage.Items[1].NewValue);

        var secondPage = await issues.ListHistoryAsync(issueId, adminId, 2, 2, CancellationToken.None);
        Assert.Single(secondPage.Items);
        Assert.Equal("标题 1", secondPage.Items[0].NewValue);
    }

    [Fact]
    public async Task ListHistory_HtmlDescription_ShowsPlainTextNotTags()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "OPS", 5);

        var current = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        await issues.UpdateAsync(issueId, adminId, new UpdateIssueRequest(
            current.Title,
            "<p></p><p>服务管理：</p><img src=\"/api/attachments/793/download\" alt=\"image.png\"><p>打开 <a href=\"http://122.51.32.81:8082\">看板</a> 检查&amp;更新</p>",
            current.Type, current.Priority, current.Column.Id, current.SprintId,
            current.Assignee?.Id, current.StoryPoints, current.DueDate, current.AutoExecute),
            CancellationToken.None);

        var history = await issues.ListHistoryAsync(issueId, adminId, 1, 10, CancellationToken.None);
        var descriptionChange = Assert.Single(history.Items, item => item.Field == "description");
        Assert.DoesNotContain("<p>", descriptionChange.NewValue);
        Assert.DoesNotContain("<img", descriptionChange.NewValue);
        Assert.DoesNotContain("<a ", descriptionChange.NewValue);
        Assert.Contains("[图片]", descriptionChange.NewValue);
        Assert.Contains("看板", descriptionChange.NewValue);
        Assert.Contains("检查&更新", descriptionChange.NewValue);
    }

    [Fact]
    public void HtmlToDisplayText_KeepsPlainFieldsUnchanged()
    {
        Assert.Equal("High", IssueService.HtmlToDisplayText("High"));
        Assert.Equal("2026-12-25", IssueService.HtmlToDisplayText("2026-12-25"));
        Assert.Equal("（空）", IssueService.HtmlToDisplayText("<p></p><br>"));
        Assert.Null(IssueService.HtmlToDisplayText(null));
    }

    [Fact]
    public void HtmlToDisplayText_TruncatedTagFragment_CleanedUp()
    {
        // 历史快照按长度截断后，残留未闭合标签碎片应被清掉（AP-205 线上取证发现）
        Assert.Equal("服务管理： [图片]打开", IssueService.HtmlToDisplayText(
            "<p>服务管理：</p><img src=\"/a\">打开 <a target=\"_blank\" rel=\"noopener n…"));
        Assert.Equal("（空）", IssueService.HtmlToDisplayText("<div class=\"x"));
    }
}
