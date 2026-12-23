using JiraLite.Api.Contracts;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Models;
using JiraLite.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Tests;

public sealed class SprintAndProjectTests
{
    [Fact]
    public async Task ListProjects_TranslatesOpenIssueCount()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var summaries = await projects.ListAsync(adminId, CancellationToken.None);

        var ops = Assert.Single(summaries, item => item.Key == "OPS");
        var doneCount = await context.Issues.CountAsync(issue =>
            issue.ProjectId == ops.Id &&
            (issue.Column!.Category == ColumnCategory.Done || issue.Column.Category == ColumnCategory.Closed));
        Assert.True(doneCount > 0);
        Assert.Equal(doneCount, ops.IssueCount - ops.OpenIssueCount);
    }

    [Fact]
    public async Task GetDashboard_TranslatesDoneCounts()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var dashboard = new DashboardService(context, access);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var result = await dashboard.GetAsync("OPS", adminId, CancellationToken.None);

        Assert.Equal(result.TotalIssues - result.OpenIssues, result.DoneIssues);
        Assert.True(result.DoneIssues > 0);
    }

    [Fact]
    public async Task SprintStats_TranslateDoneCategory()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var sprints = new SprintService(context, access);
        var mayaId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var sprintId = await TestSeed.SprintIdAsync(context, "OPS", "运维迭代 1");

        var started = await sprints.StartAsync(sprintId, mayaId, CancellationToken.None);
        Assert.Equal(2, started.IssueCount);   // LoadStatsAsync 中的 IsDone 需可翻译，否则这里直接抛异常
        Assert.Equal(0, started.DoneCount);

        var completed = await sprints.CompleteAsync(sprintId, mayaId, CancellationToken.None);
        Assert.Equal(SprintState.Completed, completed.State);
        Assert.Equal(0, completed.IssueCount); // 两条都没完成，结束迭代后回 Backlog
        Assert.Equal(0, completed.DoneCount);
    }

    [Fact]
    public async Task CompleteSprint_MovesUnfinishedIssuesBackToBacklog()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var sprints = new SprintService(context, access);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var sprintId = await TestSeed.SprintIdAsync(context, "DEMO", "Sprint 2 · 看板体验");

        var completed = await sprints.CompleteAsync(sprintId, adminId, CancellationToken.None);

        Assert.Equal(SprintState.Completed, completed.State);
        Assert.Equal(1, completed.IssueCount);   // 只有进入 Done 的 DEMO-13 留在迭代里
        Assert.Equal(1, completed.DoneCount);

        var demoId = await TestSeed.ProjectIdAsync(context, "DEMO");
        Assert.Equal(15, await context.Issues.CountAsync(issue => issue.ProjectId == demoId && issue.SprintId == null));
    }

    [Fact]
    public async Task StartSprint_RejectsSecondActiveSprint()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var sprints = new SprintService(context, access);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var futureSprintId = await TestSeed.SprintIdAsync(context, "DEMO", "Sprint 3 · 报表与打磨");

        var exception = await Assert.ThrowsAsync<DomainException>(
            () => sprints.StartAsync(futureSprintId, adminId, CancellationToken.None));

        Assert.Contains("只能有一个进行中的迭代", exception.Message);
    }

    [Fact]
    public async Task StartSprint_FillsDefaultDates()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var sprints = new SprintService(context, access);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var futureSprintId = await TestSeed.SprintIdAsync(context, "DEMO", "Sprint 3 · 报表与打磨");

        // 先结束当前迭代，才能开始下一个。
        var activeId = await TestSeed.SprintIdAsync(context, "DEMO", "Sprint 2 · 看板体验");
        await sprints.CompleteAsync(activeId, adminId, CancellationToken.None);

        var started = await sprints.StartAsync(futureSprintId, adminId, CancellationToken.None);

        Assert.Equal(SprintState.Active, started.State);
        Assert.NotNull(started.StartDate);
        Assert.NotNull(started.EndDate);
    }

    [Fact]
    public async Task DeleteColumn_MovesIssuesToFallbackColumn()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var workflow = new WorkflowService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var inReviewId = await TestSeed.ColumnIdAsync(context, "DEMO", "In Review");
        var fallbackId = await context.BoardColumns
            .Where(column => column.Project!.Key == "DEMO")
            .OrderBy(column => column.SortOrder)
            .Select(column => column.Id)
            .FirstAsync();

        await workflow.DeleteAsync("DEMO", adminId, inReviewId, CancellationToken.None);

        Assert.False(await context.BoardColumns.AnyAsync(column => column.Id == inReviewId));
        Assert.Equal(2, await context.Issues.CountAsync(issue => issue.ColumnId == fallbackId && issue.Number >= 8 && issue.Number <= 9));
    }

    [Fact]
    public async Task Workflow_CannotDeleteLastColumn()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var workflow = new WorkflowService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        // 逐个删除，直到只剩一列。
        var columns = await context.BoardColumns.Where(column => column.Project!.Key == "DEMO").OrderBy(column => column.SortOrder).ToListAsync();
        foreach (var column in columns.Skip(1))
            await workflow.DeleteAsync("DEMO", adminId, column.Id, CancellationToken.None);

        var exception = await Assert.ThrowsAsync<DomainException>(
            () => workflow.DeleteAsync("DEMO", adminId, columns[0].Id, CancellationToken.None));
        Assert.Contains("至少需要保留一列", exception.Message);
    }

    [Fact]
    public async Task Members_AddByEmail_AndProtectLastAdmin()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var mayaId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        context.Users.Add(new User
        {
            Email = "newbie@jira.local",
            DisplayName = "新同学",
            PasswordHash = "v1.invalid.invalid",
            AvatarColor = "#0ea5e9",
            CreatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        var added = await projects.AddMemberAsync("DEMO", adminId, new AddMemberRequest("newbie@jira.local", ProjectRole.Member), CancellationToken.None);
        Assert.Equal(ProjectRole.Member, added.Role);

        var duplicate = await Assert.ThrowsAsync<DomainException>(
            () => projects.AddMemberAsync("DEMO", adminId, new AddMemberRequest("newbie@jira.local", null), CancellationToken.None));
        Assert.Equal(StatusCodes.Status409Conflict, duplicate.StatusCode);

        // 把第二个管理员降级后，剩下的管理员不能被移除。
        await projects.UpdateMemberRoleAsync("DEMO", adminId, mayaId, new UpdateMemberRequest(ProjectRole.Member), CancellationToken.None);
        var lastAdmin = await Assert.ThrowsAsync<DomainException>(
            () => projects.RemoveMemberAsync("DEMO", adminId, adminId, CancellationToken.None));
        Assert.Contains("至少需要保留一名管理员", lastAdmin.Message);
    }

    [Fact]
    public async Task Comments_MemberCanPost_OtherMemberCannotDelete()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var leoId = await TestSeed.UserIdAsync(context, TestSeed.LeoEmail);
        var sofiaId = await TestSeed.UserIdAsync(context, TestSeed.SofiaEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 9);

        var comment = await comments.AddAsync(issueId, leoId, new AddCommentRequest("这条评论来自单元测试。"), CancellationToken.None);
        Assert.Equal(leoId, comment.Author.Id);

        var exception = await Assert.ThrowsAsync<DomainException>(
            () => comments.DeleteAsync(comment.Id, sofiaId, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, exception.StatusCode);

        await comments.DeleteAsync(comment.Id, leoId, CancellationToken.None);
        var remaining = await comments.ListAsync(issueId, sofiaId, CancellationToken.None);
        Assert.DoesNotContain(remaining, item => item.Id == comment.Id);
    }

    [Fact]
    public async Task Attachments_UploadDownloadRoundTrip_AndRejectsOversizedFile()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var comments = new CommentService(context, access, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 6);
        var payload = "attachment smoke test"u8.ToArray();

        var uploaded = await comments.UploadAsync(issueId, adminId, CreateFile("note.txt", payload, "text/plain"), CancellationToken.None);
        Assert.Equal(payload.Length, uploaded.SizeBytes);

        var (content, contentType, fileName) = await comments.DownloadAsync(uploaded.Id, adminId, CancellationToken.None);
        Assert.Equal(payload, content);
        Assert.Equal("text/plain", contentType);
        Assert.Equal("note.txt", fileName);

        var oversized = new byte[CommentService.MaxAttachmentBytes + 1];
        var exception = await Assert.ThrowsAsync<DomainException>(
            () => comments.UploadAsync(issueId, adminId, CreateFile("big.bin", oversized, "application/octet-stream"), CancellationToken.None));
        Assert.Contains("10 MB", exception.Message);
    }

    [Fact]
    public async Task BoardSort_RankMode_UsesPersistedRank_WhileDefaultUsesUpdatedDesc()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var sprints = new SprintService(context, access);
        var board = new BoardService(context, access, sprints, TestDatabase.CreateMapper());
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var project = await context.Projects.SingleAsync(p => p.Key == "OPS");
        var target = await context.Issues.Where(i => i.ProjectId == project.Id)
            .GroupBy(i => i.ColumnId)
            .Where(g => g.Count() >= 2)
            .OrderByDescending(g => g.Count())
            .Select(g => g.OrderBy(i => i.Id).ToList())
            .FirstAsync();
        var column = await context.BoardColumns.SingleAsync(c => c.Id == target[0].ColumnId);
        // 让 Rank 顺序与 UpdatedAtUtc 倒序相反，确保两种排序确实不同。
        var now = DateTime.UtcNow;
        target[0].Rank = 100;
        target[0].UpdatedAtUtc = now.AddMinutes(-10);
        target[1].Rank = 200;
        target[1].UpdatedAtUtc = now;
        await context.SaveChangesAsync();

        var byUpdated = await board.GetAsync("OPS", adminId, null, null, CancellationToken.None);
        var byRank = await board.GetAsync("OPS", adminId, null, "rank", CancellationToken.None);
        var updatedColumn = byUpdated.Columns.Single(c => c.Column.Id == column.Id).Issues;
        var rankColumn = byRank.Columns.Single(c => c.Column.Id == column.Id).Issues;
        Assert.Equal(target[1].Id, updatedColumn.First(i => i.Id == target[0].Id || i.Id == target[1].Id).Id);
        Assert.Equal(target[0].Id, rankColumn.First(i => i.Id == target[0].Id || i.Id == target[1].Id).Id);
    }

    private static IFormFile CreateFile(string fileName, byte[] content, string contentType)
    {
        var stream = new MemoryStream(content);
        return new FormFile(stream, 0, content.Length, "file", fileName)
        {
            Headers = new HeaderDictionary(),
            ContentType = contentType
        };
    }
}
