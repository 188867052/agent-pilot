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

        // AP-317：改用预连接列类别的数据库视图，避免 EF Core 在投影中生成列类别关联子查询。
        var issues = await db.IssueDashboardFacts
            .AsNoTracking()
            .Where(issue => issue.ProjectId == project.Id)
            .Select(issue => new
            {
                issue.ColumnId,
                issue.Type,
                issue.Priority,
                issue.AssigneeId,
                issue.SprintId,
                issue.StoryPoints,
                issue.CreatedAtUtc,
                // EF Core 无法翻译自定义扩展方法，改用可翻译的枚举比较。
                Done = issue.ColumnCategory == ColumnCategory.PendingReview || issue.ColumnCategory == ColumnCategory.Closed
            })
            .ToListAsync(cancellationToken);

        var columns = project.Columns.OrderBy(column => column.SortOrder).ToList();
        var total = issues.Count;

        var members = await db.ProjectMembers
            .AsNoTracking()
            .Where(member => member.ProjectId == project.Id)
            .Include(member => member.User)
            .OrderBy(member => member.User!.DisplayName)
            .ToListAsync(cancellationToken);

        var activeSprint = await db.Sprints
            .AsNoTracking()
            .FirstOrDefaultAsync(
                sprint => sprint.ProjectId == project.Id && sprint.State == SprintState.Active,
                cancellationToken);

        // AP-309：一次遍历完成状态 / 类型 / 优先级 / 负责人 / 创建日 / 进行中迭代六类计数。
        // 原先按列、类型、优先级、成员、14 天逐项调用 issues.Count(...)，每个维度都会把整份列表再扫一遍。
        var statusCounts = new Dictionary<int, int>();
        var typeCounts = new Dictionary<IssueType, int>();
        var priorityCounts = new Dictionary<IssuePriority, int>();
        var assigneeCounts = new Dictionary<int, int>();
        var createdByDay = new Dictionary<DateTime, int>();
        var done = 0;
        var unassigned = 0;
        var sprintTotal = 0;
        var sprintDone = 0;
        var sprintTotalPoints = 0;
        var sprintDonePoints = 0;
        foreach (var issue in issues)
        {
            if (issue.Done) done++;
            statusCounts[issue.ColumnId] = statusCounts.GetValueOrDefault(issue.ColumnId) + 1;
            typeCounts[issue.Type] = typeCounts.GetValueOrDefault(issue.Type) + 1;
            priorityCounts[issue.Priority] = priorityCounts.GetValueOrDefault(issue.Priority) + 1;
            if (issue.AssigneeId is int assigneeId)
                assigneeCounts[assigneeId] = assigneeCounts.GetValueOrDefault(assigneeId) + 1;
            else
                unassigned++;
            var createdDay = issue.CreatedAtUtc.Date;
            createdByDay[createdDay] = createdByDay.GetValueOrDefault(createdDay) + 1;
            if (activeSprint is not null && issue.SprintId == activeSprint.Id)
            {
                sprintTotal++;
                sprintTotalPoints += issue.StoryPoints;
                if (issue.Done)
                {
                    sprintDone++;
                    sprintDonePoints += issue.StoryPoints;
                }
            }
        }

        // 成员顺序先按姓名（上面查询已排序），再按各自工单数降序；无负责人的「未分配」仍追加在末尾。
        var byAssignee = members
            .Select(member => new AssigneeCountDto(
                member.UserId,
                member.User!.DisplayName,
                member.User.Email,
                member.User.AvatarColor,
                assigneeCounts.GetValueOrDefault(member.UserId)))
            .OrderByDescending(item => item.Count)
            .ToList();
        if (unassigned > 0)
            byAssignee.Add(new AssigneeCountDto(null, "未分配", null, "#94a3b8", unassigned));

        SprintProgressDto? activeSprintProgress = null;
        if (activeSprint is not null)
        {
            activeSprintProgress = new SprintProgressDto(
                activeSprint.Id,
                activeSprint.Name,
                sprintTotal,
                sprintDone,
                sprintTotalPoints,
                sprintDonePoints,
                activeSprint.EndDate);
        }

        var today = DateTime.UtcNow.Date;
        var createdLast14Days = Enumerable.Range(0, 14)
            .Select(offset =>
            {
                var day = today.AddDays(offset - 13);
                return new DailyCountDto(
                    day.ToString("yyyy-MM-dd"),
                    createdByDay.GetValueOrDefault(day));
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
                statusCounts.GetValueOrDefault(column.Id))).ToList(),
            Enum.GetValues<IssueType>()
                .Select(type => new TypeCountDto(type, typeCounts.GetValueOrDefault(type)))
                .ToList(),
            Enum.GetValues<IssuePriority>()
                .Select(priority => new PriorityCountDto(priority, priorityCounts.GetValueOrDefault(priority)))
                .ToList(),
            byAssignee,
            activeSprintProgress,
            createdLast14Days);
    }
}
