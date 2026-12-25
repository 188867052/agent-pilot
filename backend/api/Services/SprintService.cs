using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Mapping;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// Sprint 生命周期：同一项目同时只能有一个进行中的迭代；
/// 结束迭代时未完成的问题回到 Backlog，已完成的保留在迭代里作为历史。
/// </summary>
public sealed class SprintService(AppDbContext db, ProjectAccessService access)
{
    /// <summary>AP-202：迭代统计在数据库端聚合，不再把整个项目的工单行拉进内存。</summary>
    private sealed record SprintStatRow(int? SprintId, int IssueCount, int DoneCount, int TotalPoints, int DonePoints);

    public async Task<IReadOnlyList<SprintDto>> GetSprintsAsync(Project project, CancellationToken cancellationToken)
    {
        var sprints = await db.Sprints
            .AsNoTracking()
            .Where(sprint => sprint.ProjectId == project.Id)
            .ToListAsync(cancellationToken);

        var stats = await LoadStatsAsync(project.Id, cancellationToken);

        return sprints
            .OrderBy(sprint => sprint.State switch
            {
                SprintState.Active => 0,
                SprintState.Future => 1,
                _ => 2
            })
            .ThenByDescending(sprint => sprint.StartDate ?? sprint.CreatedAtUtc)
            .Select(sprint => ToDto(sprint, stats))
            .ToList();
    }

    public async Task<BacklogDto> GetBacklogAsync(string projectKey, int userId, CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);

        var sprints = await GetSprintsAsync(project, cancellationToken);
        var issues = await db.Issues
            .AsNoTracking()
            .Where(issue => issue.ProjectId == project.Id)
            .OrderBy(issue => issue.Rank)
            .Select(IssueProjection.Summary)
            .ToListAsync(cancellationToken);

        var openSprints = sprints
            .Where(sprint => sprint.State != SprintState.Completed)
            .Select(sprint => new SprintWithIssuesDto(
                sprint,
                issues.Where(issue => issue.SprintId == sprint.Id).ToList()))
            .ToList();

        return new BacklogDto(
            openSprints,
            issues.Where(issue => issue.SprintId == null).ToList(),
            sprints.Where(sprint => sprint.State == SprintState.Completed).ToList());
    }

    public async Task<SprintDto> CreateAsync(
        string projectKey,
        int userId,
        CreateSprintRequest request,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Member, cancellationToken);
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length == 0)
            throw new DomainException("请输入迭代名称。");

        var sprint = new Sprint
        {
            ProjectId = project.Id,
            Name = name,
            Goal = TextOrNull(request.Goal),
            State = SprintState.Future,
            StartDate = request.StartDate,
            EndDate = request.EndDate,
            CreatedAtUtc = DateTime.UtcNow
        };

        db.Sprints.Add(sprint);
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(sprint, []);
    }

    public async Task<SprintDto> UpdateAsync(
        int sprintId,
        int userId,
        UpdateSprintRequest request,
        CancellationToken cancellationToken)
    {
        var (sprint, _) = await RequireSprintAsync(sprintId, userId, ProjectRole.Member, cancellationToken);

        if (!string.IsNullOrWhiteSpace(request.Name))
            sprint.Name = request.Name.Trim();
        if (request.Goal is not null)
            sprint.Goal = TextOrNull(request.Goal);
        if (request.StartDate is not null)
            sprint.StartDate = request.StartDate;
        if (request.EndDate is not null)
            sprint.EndDate = request.EndDate;

        await db.SaveChangesAsync(cancellationToken);
        var stats = await LoadStatsAsync(sprint.ProjectId, cancellationToken);
        return ToDto(sprint, stats);
    }

    public async Task<SprintDto> StartAsync(int sprintId, int userId, CancellationToken cancellationToken)
    {
        var (sprint, _) = await RequireSprintAsync(sprintId, userId, ProjectRole.Member, cancellationToken);
        if (sprint.State == SprintState.Active)
            throw new DomainException("该迭代已经开始。");
        if (sprint.State == SprintState.Completed)
            throw new DomainException("已结束的迭代不能重新开始。");

        var activeExists = await db.Sprints.AnyAsync(
            item => item.ProjectId == sprint.ProjectId && item.State == SprintState.Active && item.Id != sprint.Id,
            cancellationToken);
        if (activeExists)
            throw new DomainException("同一项目同时只能有一个进行中的迭代。");

        var today = DateTime.UtcNow.Date;
        sprint.State = SprintState.Active;
        sprint.StartDate ??= today;
        sprint.EndDate ??= today.AddDays(14);
        await db.SaveChangesAsync(cancellationToken);

        var stats = await LoadStatsAsync(sprint.ProjectId, cancellationToken);
        return ToDto(sprint, stats);
    }

    public async Task<SprintDto> CompleteAsync(int sprintId, int userId, CancellationToken cancellationToken)
    {
        var (sprint, _) = await RequireSprintAsync(sprintId, userId, ProjectRole.Member, cancellationToken);
        if (sprint.State != SprintState.Active)
            throw new DomainException("只有进行中的迭代可以结束。");

        // EF Core 无法把自定义扩展方法 IsDone() 翻译成 SQL，改成可翻译的枚举比较。
        var doneColumnIds = await db.BoardColumns
            .Where(column => column.ProjectId == sprint.ProjectId &&
                             (column.Category == ColumnCategory.PendingReview || column.Category == ColumnCategory.Closed))
            .Select(column => column.Id)
            .ToListAsync(cancellationToken);

        // 未完成的问题回到 Backlog，等下一次规划。
        await db.Issues
            .Where(issue => issue.SprintId == sprint.Id && !doneColumnIds.Contains(issue.ColumnId))
            .ExecuteUpdateAsync(setters => setters.SetProperty(issue => issue.SprintId, (int?)null), cancellationToken);

        sprint.State = SprintState.Completed;
        sprint.EndDate ??= DateTime.UtcNow.Date;
        await db.SaveChangesAsync(cancellationToken);

        var stats = await LoadStatsAsync(sprint.ProjectId, cancellationToken);
        return ToDto(sprint, stats);
    }

    public async Task DeleteAsync(int sprintId, int userId, CancellationToken cancellationToken)
    {
        var (sprint, _) = await RequireSprintAsync(sprintId, userId, ProjectRole.Member, cancellationToken);
        if (sprint.State == SprintState.Active)
            throw new DomainException("进行中的迭代不能删除，请先结束迭代。");

        await db.Issues
            .Where(issue => issue.SprintId == sprint.Id)
            .ExecuteUpdateAsync(setters => setters.SetProperty(issue => issue.SprintId, (int?)null), cancellationToken);

        db.Sprints.Remove(sprint);
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task<(Sprint Sprint, ProjectMember Membership)> RequireSprintAsync(
        int sprintId,
        int userId,
        ProjectRole minimum,
        CancellationToken cancellationToken)
    {
        var sprint = await db.Sprints
            .Include(item => item.Project)
            .FirstOrDefaultAsync(item => item.Id == sprintId, cancellationToken)
            ?? throw new DomainException("迭代不存在。", StatusCodes.Status404NotFound);

        var (_, membership) = await access.RequireProjectAsync(sprint.Project!.Key, userId, minimum, cancellationToken);
        return (sprint, membership);
    }

    /// <summary>
    /// 一次 GROUP BY 拿全项目的迭代统计。
    /// EF Core 无法把自定义扩展方法 IsDone() 翻译成 SQL，这里用可翻译的枚举比较。
    /// </summary>
    private async Task<List<SprintStatRow>> LoadStatsAsync(int projectId, CancellationToken cancellationToken) =>
        await db.Issues
            .AsNoTracking()
            .Where(issue => issue.ProjectId == projectId)
            .GroupBy(issue => issue.SprintId)
            .Select(group => new SprintStatRow(
                group.Key,
                group.Count(),
                group.Count(issue => issue.Column != null &&
                                    (issue.Column.Category == ColumnCategory.PendingReview ||
                                     issue.Column.Category == ColumnCategory.Closed)),
                group.Sum(issue => issue.StoryPoints ?? 0),
                group.Sum(issue => issue.Column != null &&
                                  (issue.Column.Category == ColumnCategory.PendingReview ||
                                   issue.Column.Category == ColumnCategory.Closed)
                    ? issue.StoryPoints ?? 0
                    : 0)))
            .ToListAsync(cancellationToken);

    private static SprintDto ToDto(Sprint sprint, IReadOnlyList<SprintStatRow> stats)
    {
        var stat = stats.FirstOrDefault(item => item.SprintId == sprint.Id);
        return new SprintDto(
            sprint.Id,
            sprint.Name,
            sprint.Goal,
            sprint.State,
            sprint.StartDate,
            sprint.EndDate,
            stat?.IssueCount ?? 0,
            stat?.DoneCount ?? 0,
            stat?.TotalPoints ?? 0,
            stat?.DonePoints ?? 0);
    }

    private static string? TextOrNull(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
