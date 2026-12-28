using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class IssueWorkflowTests
{
    [Fact]
    public async Task Create_AssignsSequentialKeyAndAppendsToColumn()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var todoId = await TestSeed.ColumnIdAsync(context, "DEMO", "Todo");

        var created = await issues.CreateAsync("DEMO", adminId, new CreateIssueRequest(
            "新增：列表页支持批量修改优先级",
            "多选后统一设置优先级。",
            IssueType.Task,
            IssuePriority.High,
            todoId,
            null,
            null,
            3,
            null,
            null), CancellationToken.None);

        Assert.Equal("DEMO-25", created.Key);
        Assert.Equal(todoId, created.Column.Id);
        Assert.Equal(IssuePriority.High, created.Priority);
        Assert.Equal(adminId, created.Reporter.Id);
        Assert.True(created.Rank > 0);
    }

    [Fact]
    public async Task Move_ToDoneColumnSetsCompletion_AndBackClearsIt()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var doneId = await TestSeed.ColumnIdAsync(context, "DEMO", "Pending Verification");
        var todoId = await TestSeed.ColumnIdAsync(context, "DEMO", "Todo");
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);

        var moved = await issues.MoveAsync(issueId, adminId, new MoveIssueRequest(doneId, null), CancellationToken.None);
        Assert.Equal(ColumnCategory.PendingReview, moved.ColumnCategory);

        var detail = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        Assert.NotNull(detail.CompletedAtUtc);

        await issues.MoveAsync(issueId, adminId, new MoveIssueRequest(todoId, null), CancellationToken.None);
        detail = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        Assert.Null(detail.CompletedAtUtc);
        Assert.Equal(ColumnCategory.Todo, detail.Column.Category);
    }

    [Fact]
    public async Task Move_BeforeIssueInsertsBetweenNeighbours()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var inProgressId = await TestSeed.ColumnIdAsync(context, "DEMO", "In Progress");
        var movingId = await TestSeed.IssueIdAsync(context, "DEMO", 14); // rank 4096
        var beforeId = await TestSeed.IssueIdAsync(context, "DEMO", 6);   // rank 2048

        var moved = await issues.MoveAsync(movingId, adminId, new MoveIssueRequest(inProgressId, beforeId), CancellationToken.None);

        // 落在 1024（DEMO-5）与 2048（DEMO-6）之间。
        Assert.Equal(1536d, moved.Rank);
    }

    [Fact]
    public async Task Move_WithExpectedFromColumn_CasSucceedsOnlyWhileStillInExpectedColumn()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);
        var sourceColumnId = await context.Issues.Where(item => item.Id == issueId)
            .Select(item => item.ColumnId).SingleAsync();
        var columns = await context.BoardColumns.Where(item => item.Project!.Key == "DEMO")
            .OrderBy(item => item.SortOrder).ToListAsync();
        var target = columns.First(item => item.Id != sourceColumnId);
        var third = columns.First(item => item.Id != sourceColumnId && item.Id != target.Id);

        // 条件匹配：仍在上一次读到的列，原子移动成功。
        var moved = await issues.MoveAsync(issueId, adminId,
            new MoveIssueRequest(target.Id, null, ExpectedFromColumnId: sourceColumnId), CancellationToken.None);
        Assert.Equal(target.Id, moved.ColumnId);

        // 再次携带旧的期望列（模拟两个 Agent 同时抢同一工单，后者到达时已被前者移走）：409 冲突且不覆盖。
        var conflict = await Assert.ThrowsAsync<DomainException>(() => issues.MoveAsync(issueId, adminId,
            new MoveIssueRequest(third.Id, null, ExpectedFromColumnId: sourceColumnId), CancellationToken.None));
        Assert.Equal(StatusCodes.Status409Conflict, conflict.StatusCode);
        Assert.Contains("已被他人领取或移动", conflict.Message);
        var detail = await issues.GetAsync(issueId, adminId, CancellationToken.None);
        Assert.Equal(target.Id, detail.Column.Id);
        Assert.Equal(1, columns.Count(item => item.Id == sourceColumnId)); // 源列仍在（未被移动）
    }

    [Fact]
    public async Task Move_WithUnknownExpectedFromColumn_ReturnsNotFound()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);
        var targetId = await TestSeed.ColumnIdAsync(context, "DEMO", "In Progress");

        var error = await Assert.ThrowsAsync<DomainException>(() => issues.MoveAsync(issueId, adminId,
            new MoveIssueRequest(targetId, null, ExpectedFromColumnId: 999999), CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, error.StatusCode);
    }

    [Fact]
    public async Task Query_AppliesTypeSearchAndBacklogFilters()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var bugs = await issues.QueryAsync("DEMO", adminId, new IssueQuery { Type = IssueType.Bug }, CancellationToken.None);
        Assert.Equal(2, bugs.Count);
        Assert.All(bugs, issue => Assert.Equal(IssueType.Bug, issue.Type));

        var searched = await issues.QueryAsync("DEMO", adminId, new IssueQuery { Search = "拖拽" }, CancellationToken.None);
        Assert.Equal(4, searched.Count);
        Assert.Contains(searched, issue => issue.Key == "DEMO-5");  // 命中标题
        Assert.Contains(searched, issue => issue.Key == "DEMO-19"); // 只命中描述

        var backlog = await issues.QueryAsync("DEMO", adminId, new IssueQuery { Backlog = true }, CancellationToken.None);
        Assert.Equal(6, backlog.Count);
        Assert.All(backlog, issue => Assert.Null(issue.SprintId));
    }

    [Fact]
    public async Task Query_SearchMatchesCommentBody_AP97()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var target = (await issues.QueryAsync("DEMO", adminId, new IssueQuery(), CancellationToken.None))[0];
        await comments.AddAsync(target.Id, adminId, new AddCommentRequest("AP97_UNIQUE_COMMENT_NEEDLE"), CancellationToken.None);

        var matched = await issues.QueryAsync("DEMO", adminId, new IssueQuery { Search = "AP97_UNIQUE_COMMENT_NEEDLE" }, CancellationToken.None);
        Assert.Single(matched);
        Assert.Equal(target.Id, matched[0].Id);
    }

    [Fact]
    public async Task Viewer_CannotModifyIssues()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var kaiId = await TestSeed.UserIdAsync(context, TestSeed.KaiEmail);
        var demoId = await TestSeed.ProjectIdAsync(context, "DEMO");
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);

        var membership = await context.ProjectMembers.SingleAsync(item => item.ProjectId == demoId && item.UserId == kaiId);
        membership.Role = ProjectRole.Viewer;
        await context.SaveChangesAsync();

        var exception = await Assert.ThrowsAsync<DomainException>(
            () => issues.MoveAsync(issueId, kaiId, new MoveIssueRequest(1, null), CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, exception.StatusCode);

        // 只读成员依然可以读。
        var board = await new BoardService(context, access, new SprintService(context, access), TestDatabase.CreateMapper())
            .GetAsync("DEMO", kaiId, null, cancellationToken: CancellationToken.None);
        Assert.NotEmpty(board.Columns);
    }

    [Fact]
    public async Task Delete_RemovesIssueTogetherWithComments()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);

        await issues.DeleteAsync(issueId, adminId, CancellationToken.None);

        Assert.False(await context.Issues.AnyAsync(issue => issue.Id == issueId));
        Assert.False(await context.Comments.AnyAsync(comment => comment.IssueId == issueId));
    }
}
