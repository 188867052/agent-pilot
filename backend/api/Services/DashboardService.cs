using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

public sealed class DashboardService(AppDbContext db, ProjectAccessService access)
{
    public async Task<DashboardDto> GetAsync(string projectKey, int userId, CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);

        var issues = await db.Issues
            .AsNoTracking()
            .Where(issue => issue.ProjectId == project.Id)
            .Select(issue => new
            {
                issue.ColumnId,
                issue.Type,
                issue.Priority,
                issue.AssigneeId,
                issue.SprintId,
                Points = issue.StoryPoints ?? 0,
                issue.CreatedAtUtc,
                // EF Core 无法翻译自定义扩展方法，改用可翻译的枚举比较。
                Done = issue.Column != null &&
                       (issue.Column.Category == ColumnCategory.PendingReview || issue.Column.Category == ColumnCategory.Closed)
            })
            .ToListAsync(cancellationToken);

        var columns = project.Columns.OrderBy(column => column.SortOrder).ToList();
        var total = issues.Count;
        var done = issues.Count(issue => issue.Done);

        var members = await db.ProjectMembers
            .AsNoTracking()
            .Where(member => member.ProjectId == project.Id)
            .Include(member => member.User)
            .OrderBy(member => member.User!.DisplayName)
            .ToListAsync(cancellationToken);

        var byAssignee = members
            .Select(member => new AssigneeCountDto(
                member.UserId,
                member.User!.DisplayName,
                member.User.Email,
                member.User.AvatarColor,
                issues.Count(issue => issue.AssigneeId == member.UserId)))
            .OrderByDescending(item => item.Count)
            .ToList();

        var unassigned = issues.Count(issue => issue.AssigneeId == null);
        if (unassigned > 0)
            byAssignee.Add(new AssigneeCountDto(null, "未分配", null, "#94a3b8", unassigned));

        var activeSprint = await db.Sprints
            .AsNoTracking()
            .FirstOrDefaultAsync(
                sprint => sprint.ProjectId == project.Id && sprint.State == SprintState.Active,
                cancellationToken);

        SprintProgressDto? activeSprintProgress = null;
        if (activeSprint is not null)
        {
            var sprintIssues = issues.Where(issue => issue.SprintId == activeSprint.Id).ToList();
            activeSprintProgress = new SprintProgressDto(
                activeSprint.Id,
                activeSprint.Name,
                sprintIssues.Count,
                sprintIssues.Count(issue => issue.Done),
                sprintIssues.Sum(issue => issue.Points),
                sprintIssues.Where(issue => issue.Done).Sum(issue => issue.Points),
                activeSprint.EndDate);
        }

        var today = DateTime.UtcNow.Date;
        var createdLast14Days = Enumerable.Range(0, 14)
            .Select(offset =>
            {
                var day = today.AddDays(offset - 13);
                return new DailyCountDto(
                    day.ToString("yyyy-MM-dd"),
                    issues.Count(issue => issue.CreatedAtUtc.Date == day));
            })
            .ToList();

        return new DashboardDto(
            total,
            total - done,
            done,
            unassigned,
            total == 0 ? 0 : Math.Round((double)done / total, 4),
            columns.Select(column => new StatusCountDto(
                column.Id,
                column.Name,
                column.Category,
                issues.Count(issue => issue.ColumnId == column.Id))).ToList(),
            Enum.GetValues<IssueType>()
                .Select(type => new TypeCountDto(type, issues.Count(issue => issue.Type == type)))
                .ToList(),
            Enum.GetValues<IssuePriority>()
                .Select(priority => new PriorityCountDto(priority, issues.Count(issue => issue.Priority == priority)))
                .ToList(),
            byAssignee,
            activeSprintProgress,
            createdLast14Days);
    }
}
