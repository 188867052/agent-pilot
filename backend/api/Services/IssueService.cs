using AutoMapper;
using JiraLite.Api.Contracts;
using JiraLite.Api.Data;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Mapping;
using JiraLite.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Services;

/// <summary>
/// 问题创建 / 编辑 / 删除 / 拖拽排序。拖拽用 Rank（REAL）+ 相邻两条取中点，
/// 比“整列重排”少写库，也不会因为并发拖动把顺序打乱。
/// </summary>
public sealed class IssueService(AppDbContext db, ProjectAccessService access, IMapper mapper)
{
    private const double RankStep = 1024;

    public async Task<IReadOnlyList<IssueSummaryDto>> QueryAsync(
        string projectKey,
        int userId,
        IssueQuery query,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        var issues = db.Issues.AsNoTracking().Where(issue => issue.ProjectId == project.Id);

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var term = query.Search.Trim();
            issues = issues.Where(issue => issue.Title.Contains(term) ||
                                           (issue.Description != null && issue.Description.Contains(term)));
        }

        if (query.Type is IssueType type)
            issues = issues.Where(issue => issue.Type == type);
        if (query.Priority is IssuePriority priority)
            issues = issues.Where(issue => issue.Priority == priority);
        if (query.ColumnId is int columnId)
            issues = issues.Where(issue => issue.ColumnId == columnId);
        if (query.SprintId is int sprintId)
            issues = issues.Where(issue => issue.SprintId == sprintId);
        if (query.AssigneeId is int assigneeId)
            issues = issues.Where(issue => issue.AssigneeId == assigneeId);
        if (query.Unassigned == true)
            issues = issues.Where(issue => issue.AssigneeId == null);
        if (query.Backlog == true)
            issues = issues.Where(issue => issue.SprintId == null);

        issues = query.Sort switch
        {
            "updated" => issues.OrderByDescending(issue => issue.UpdatedAtUtc),
            "created" => issues.OrderByDescending(issue => issue.CreatedAtUtc),
            _ => issues.OrderBy(issue => issue.Rank)
        };

        var result = await issues.Select(IssueProjection.Summary).ToListAsync(cancellationToken);

        return string.Equals(query.Sort, "priority", StringComparison.OrdinalIgnoreCase)
            ? result.OrderByDescending(issue => issue.Priority).ThenByDescending(issue => issue.UpdatedAtUtc).ToList()
            : result;
    }

    public async Task<IssueDetailDto> GetAsync(int issueId, int userId, CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken);
        return mapper.Map<IssueDetailDto>(issue);
    }

    /// <summary>按 "PROJECT-123" 形式的问题 key 查询，供扁平化详情页 URL 使用。</summary>
    public async Task<IssueDetailDto> GetByKeyAsync(string issueKey, int userId, CancellationToken cancellationToken)
    {
        var issue = await access.LoadIssueByKeyAsync(issueKey, cancellationToken)
            ?? throw new DomainException("问题不存在。", StatusCodes.Status404NotFound);
        await access.RequireProjectAsync(issue.Project!.Key, userId, ProjectRole.Viewer, cancellationToken);
        return mapper.Map<IssueDetailDto>(issue);
    }

    public async Task<IssueDetailDto> CreateAsync(
        string projectKey,
        int userId,
        CreateIssueRequest request,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Member, cancellationToken);
        var title = (request.Title ?? string.Empty).Trim();
        if (title.Length == 0)
            throw new DomainException("请输入问题标题。");

        var column = await ResolveColumnAsync(project, request.ColumnId, cancellationToken);
        var sprintId = await ResolveSprintIdAsync(project.Id, request.SprintId, cancellationToken);

        if (request.AssigneeId is int assigneeId)
            await access.EnsureMemberAsync(project.Id, assigneeId, cancellationToken);

        if (request.StoryPoints is < 0)
            throw new DomainException("故事点不能为负数。");

        var now = DateTime.UtcNow;
        var number = (await db.Issues
            .Where(issue => issue.ProjectId == project.Id)
            .MaxAsync(issue => (int?)issue.Number, cancellationToken) ?? 0) + 1;

        var issue = new Issue
        {
            ProjectId = project.Id,
            Number = number,
            Title = title,
            Description = TextOrNull(request.Description),
            Type = request.Type ?? IssueType.Task,
            Priority = request.Priority ?? IssuePriority.Medium,
            ColumnId = column.Id,
            SprintId = sprintId,
            AssigneeId = request.AssigneeId,
            ReporterId = userId,
            Rank = await NextRankAsync(column.Id, null, cancellationToken),
            StoryPoints = request.StoryPoints,
            DueDate = request.DueDate,
            AutoExecute = request.AutoExecute ?? true,
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
            CompletedAtUtc = column.Category == ColumnCategory.Done ? now : null
        };

        db.Issues.Add(issue);
        await db.SaveChangesAsync(cancellationToken);

        return await GetAsync(issue.Id, userId, cancellationToken);
    }

    /// <summary>整单替换语义：前端编辑弹窗每次都提交完整字段，null 表示清空。</summary>
    public async Task<IssueDetailDto> UpdateAsync(
        int issueId,
        int userId,
        UpdateIssueRequest request,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken);
        var project = issue.Project!;

        if (request.Title is not null)
        {
            var title = request.Title.Trim();
            if (title.Length == 0)
                throw new DomainException("请输入问题标题。");
            issue.Title = title;
        }

        if (request.Description is not null)
            issue.Description = TextOrNull(request.Description);
        if (request.Type is IssueType type)
            issue.Type = type;
        if (request.Priority is IssuePriority priority)
            issue.Priority = priority;

        if (request.AssigneeId is int assigneeId)
            await access.EnsureMemberAsync(project.Id, assigneeId, cancellationToken);
        issue.AssigneeId = request.AssigneeId;

        if (request.StoryPoints is < 0)
            throw new DomainException("故事点不能为负数。");
        issue.StoryPoints = request.StoryPoints;
        issue.DueDate = request.DueDate;
        if (request.AutoExecute is bool autoExecute)
            issue.AutoExecute = autoExecute;
        issue.SprintId = await ResolveSprintIdAsync(project.Id, request.SprintId, cancellationToken);

        if (request.ColumnId is int columnId && columnId != issue.ColumnId)
        {
            var column = await ResolveColumnAsync(project, columnId, cancellationToken);
            issue.ColumnId = column.Id;
            issue.Rank = await NextRankAsync(column.Id, issue.Id, cancellationToken);
            ApplyCompletion(issue, column, DateTime.UtcNow);
        }

        issue.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        return await GetAsync(issue.Id, userId, cancellationToken);
    }

    public async Task<IssueSummaryDto> MoveAsync(
        int issueId,
        int userId,
        MoveIssueRequest request,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken);
        var column = await db.BoardColumns
            .FirstOrDefaultAsync(item => item.Id == request.ColumnId && item.ProjectId == issue.ProjectId, cancellationToken)
            ?? throw new DomainException("目标列不存在。", StatusCodes.Status404NotFound);

        var newRank = await ResolveDropRankAsync(issue, column, request.BeforeIssueId, cancellationToken);

        issue.ColumnId = column.Id;
        issue.Rank = newRank;
        ApplyCompletion(issue, column, DateTime.UtcNow);
        issue.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        return await SummaryAsync(issue.Id, cancellationToken);
    }

    public async Task<IssueSummaryDto> AssignSprintAsync(
        int issueId,
        int userId,
        int? sprintId,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken);
        issue.SprintId = await ResolveSprintIdAsync(issue.ProjectId, sprintId, cancellationToken);
        issue.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        return await SummaryAsync(issue.Id, cancellationToken);
    }

    public async Task DeleteAsync(int issueId, int userId, CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken);
        db.Issues.Remove(issue);
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task<double> ResolveDropRankAsync(
        Issue issue,
        BoardColumn column,
        int? beforeIssueId,
        CancellationToken cancellationToken)
    {
        if (beforeIssueId is not int beforeId || beforeId == issue.Id)
            return await NextRankAsync(column.Id, issue.Id, cancellationToken);

        var before = await db.Issues.AsNoTracking()
            .FirstOrDefaultAsync(item => item.Id == beforeId && item.ProjectId == issue.ProjectId, cancellationToken)
            ?? throw new DomainException("目标位置不存在。");

        var previousRank = await db.Issues
            .Where(item => item.ColumnId == column.Id && item.Id != issue.Id && item.Rank < before.Rank)
            .MaxAsync(item => (double?)item.Rank, cancellationToken);

        return previousRank is null ? before.Rank - RankStep : (previousRank.Value + before.Rank) / 2;
    }

    private async Task<double> NextRankAsync(int columnId, int? excludeIssueId, CancellationToken cancellationToken)
    {
        var maxRank = await db.Issues
            .Where(item => item.ColumnId == columnId && item.Id != excludeIssueId)
            .MaxAsync(item => (double?)item.Rank, cancellationToken);

        return (maxRank ?? 0) + RankStep;
    }

    private async Task<BoardColumn> ResolveColumnAsync(Project project, int? columnId, CancellationToken cancellationToken)
    {
        if (columnId is int id)
        {
            var column = await db.BoardColumns
                .FirstOrDefaultAsync(item => item.Id == id && item.ProjectId == project.Id, cancellationToken);
            return column ?? throw new DomainException("看板列不存在。", StatusCodes.Status404NotFound);
        }

        var fallback = await db.BoardColumns
            .Where(item => item.ProjectId == project.Id)
            .OrderBy(item => item.SortOrder)
            .FirstOrDefaultAsync(cancellationToken);

        return fallback ?? throw new DomainException("项目还没有任何看板列。");
    }

    private async Task<int?> ResolveSprintIdAsync(int projectId, int? sprintId, CancellationToken cancellationToken)
    {
        if (sprintId is not int id || id == 0)
            return null;

        var sprint = await db.Sprints
            .FirstOrDefaultAsync(item => item.Id == id && item.ProjectId == projectId, cancellationToken)
            ?? throw new DomainException("迭代不存在。", StatusCodes.Status404NotFound);

        if (sprint.State == SprintState.Completed)
            throw new DomainException("已结束的迭代不能再加入问题。");

        return sprint.Id;
    }

    private static void ApplyCompletion(Issue issue, BoardColumn column, DateTime now)
    {
        if (column.Category == ColumnCategory.Done)
            issue.CompletedAtUtc ??= now;
        else
            issue.CompletedAtUtc = null;
    }

    private Task<IssueSummaryDto> SummaryAsync(int issueId, CancellationToken cancellationToken) =>
        db.Issues.AsNoTracking()
            .Where(issue => issue.Id == issueId)
            .Select(IssueProjection.Summary)
            .SingleAsync(cancellationToken);

    private static string? TextOrNull(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
