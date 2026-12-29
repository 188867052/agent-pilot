using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-299：Agent（MCP move_issue / claim / 调迭代）与看板移动改状态、改迭代也要写入变更历史。</summary>
public sealed class IssueMoveHistoryTests
{
    [Fact]
    public async Task Move_AcrossColumns_RecordsStatusHistory_WithActor()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var agentId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);
        var detail = await issues.GetAsync(issueId, agentId, CancellationToken.None);
        var original = detail.Column;
        var columns = await context.BoardColumns.AsNoTracking().Where(item => item.ProjectId == detail.ProjectId).OrderBy(item => item.SortOrder).ToListAsync();
        var target1 = columns.First(item => item.Id != original.Id);
        var target2 = columns.First(item => item.Id != original.Id && item.Id != target1.Id);

        await issues.MoveAsync(issueId, agentId, new MoveIssueRequest(target1.Id, null), CancellationToken.None);
        await issues.MoveAsync(issueId, agentId, new MoveIssueRequest(target2.Id, null), CancellationToken.None);

        var history = await context.IssueHistories.AsNoTracking()
            .Where(item => item.IssueId == issueId && item.Field == "columnId")
            .OrderBy(item => item.Id)
            .ToListAsync();
        Assert.Equal(2, history.Count);
        Assert.All(history, item => Assert.Equal(agentId, item.ActorId));
        Assert.Equal(original.Name, history[0].OldValue);
        Assert.Equal(target1.Name, history[0].NewValue);
        Assert.Equal(target1.Name, history[1].OldValue);
        Assert.Equal(target2.Name, history[1].NewValue);
        Assert.All(history, item => Assert.Equal("状态", item.FieldLabel));
    }

    [Fact]
    public async Task Move_WithinSameColumn_DoesNotRecordStatusHistory()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var agentId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);
        var detail = await issues.GetAsync(issueId, agentId, CancellationToken.None);

        await issues.MoveAsync(issueId, agentId, new MoveIssueRequest(detail.Column.Id, null), CancellationToken.None);

        Assert.False(await context.IssueHistories.AsNoTracking().AnyAsync(item => item.IssueId == issueId && item.Field == "columnId"));
    }

    [Fact]
    public async Task Move_ConditionalCas_RecordsStatusHistory_OnlyWhenSucceeded()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var agentId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);
        var detail = await issues.GetAsync(issueId, agentId, CancellationToken.None);
        var source = detail.Column;
        var columns = await context.BoardColumns.AsNoTracking().Where(item => item.ProjectId == detail.ProjectId).OrderBy(item => item.SortOrder).ToListAsync();
        var target = columns.First(item => item.Id != source.Id);
        var third = columns.First(item => item.Id != source.Id && item.Id != target.Id);

        // 条件匹配：CAS 领取成功并记一条历史。
        await issues.MoveAsync(issueId, agentId, new MoveIssueRequest(target.Id, null, ExpectedFromColumnId: source.Id), CancellationToken.None);
        // 用旧的期望列再次 CAS：409 冲突，不得多记历史。
        await Assert.ThrowsAsync<DomainException>(() => issues.MoveAsync(
            issueId, agentId, new MoveIssueRequest(third.Id, null, ExpectedFromColumnId: source.Id), CancellationToken.None));

        var history = await context.IssueHistories.AsNoTracking()
            .Where(item => item.IssueId == issueId && item.Field == "columnId")
            .ToListAsync();
        var record = Assert.Single(history);
        Assert.Equal(agentId, record.ActorId);
        Assert.Equal(source.Name, record.OldValue);
        Assert.Equal(target.Name, record.NewValue);
    }

    [Fact]
    public async Task AssignSprint_RecordsSprintHistory_AndClearToBacklog()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var issues = new IssueService(context, access, TestDatabase.CreateMapper());
        var agentId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "DEMO", 5);
        var before = await issues.GetAsync(issueId, agentId, CancellationToken.None);
        var previousSprint = before.SprintName ?? "Backlog";
        var projectId = await TestSeed.ProjectIdAsync(context, "DEMO");
        var sprint = new Sprint { ProjectId = projectId, Name = "AP299 Sprint", State = SprintState.Active, CreatedAtUtc = DateTime.UtcNow };
        context.Sprints.Add(sprint);
        await context.SaveChangesAsync();

        await issues.AssignSprintAsync(issueId, agentId, sprint.Id, CancellationToken.None);
        await issues.AssignSprintAsync(issueId, agentId, null, CancellationToken.None);

        var history = await context.IssueHistories.AsNoTracking()
            .Where(item => item.IssueId == issueId && item.Field == "sprintId")
            .OrderBy(item => item.Id)
            .ToListAsync();
        Assert.Equal(2, history.Count);
        Assert.All(history, item => Assert.Equal(agentId, item.ActorId));
        Assert.All(history, item => Assert.Equal("迭代", item.FieldLabel));
        Assert.Equal(previousSprint, history[0].OldValue);
        Assert.Equal("AP299 Sprint", history[0].NewValue);
        Assert.Equal("AP299 Sprint", history[1].OldValue);
        Assert.Equal("Backlog", history[1].NewValue);
    }
}
