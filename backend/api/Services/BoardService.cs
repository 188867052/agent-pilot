using AutoMapper;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Mapping;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

public sealed class BoardService(AppDbContext db, ProjectAccessService access, SprintService sprints, IMapper mapper)
{
    /// <summary>
    /// 看板数据：列 + 每列的问题。sprintId 为空时展示全部问题，
    /// 否则只展示该迭代内的问题（前端可切换“当前迭代 / 全部”）。
    /// </summary>
    public async Task<BoardDto> GetAsync(
        string projectKey,
        int userId,
        int? sprintId,
        CancellationToken cancellationToken = default)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);

        var columns = project.Columns
            .OrderBy(column => column.SortOrder)
            .Select(column => mapper.Map<ColumnDto>(column))
            .ToList();

        var issuesQuery = db.Issues.AsNoTracking().Where(issue => issue.ProjectId == project.Id);
        if (sprintId is int id)
            issuesQuery = issuesQuery.Where(issue => issue.SprintId == id);

        // JIRA-45 / AP-80: 始终按最新修改时间倒序，最近更新的卡片排在最前；Rank 仅作同时间兜底。
        var issues = await issuesQuery
            .OrderByDescending(issue => issue.UpdatedAtUtc)
            .ThenBy(issue => issue.Rank)
            .Select(IssueProjection.Summary)
            .ToListAsync(cancellationToken);

        var sprintList = await sprints.GetSprintsAsync(project, cancellationToken);

        return new BoardDto(
            columns.Select(column => new BoardColumnDto(
                column,
                issues.Where(issue => issue.ColumnId == column.Id).ToList())).ToList(),
            sprintList.FirstOrDefault(sprint => sprint.State == SprintState.Active),
            sprintList);
    }
}
