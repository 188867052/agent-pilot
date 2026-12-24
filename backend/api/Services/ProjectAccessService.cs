using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// 项目级权限校验：所有项目 / 问题接口都要先过这里。
/// 角色按 Viewer &lt; Member &lt; Admin 比较，非成员一律 403。
/// </summary>
public sealed class ProjectAccessService(AppDbContext db)
{
    public async Task<Project> FindProjectAsync(string projectKey, CancellationToken cancellationToken)
    {
        var normalized = (projectKey ?? string.Empty).Trim().ToUpperInvariant();
        return await db.Projects
            .Include(project => project.Lead)
            .Include(project => project.Columns)
            .FirstOrDefaultAsync(project => project.Key == normalized, cancellationToken)
            ?? throw new DomainException("项目不存在。", StatusCodes.Status404NotFound);
    }

    public async Task<(Project Project, ProjectMember Membership)> RequireProjectAsync(
        string projectKey,
        int userId,
        ProjectRole minimum = ProjectRole.Viewer,
        CancellationToken cancellationToken = default)
    {
        var project = await FindProjectAsync(projectKey, cancellationToken);
        var membership = await db.ProjectMembers
            .FirstOrDefaultAsync(item => item.ProjectId == project.Id && item.UserId == userId, cancellationToken)
            ?? throw new DomainException("你不是该项目成员。", StatusCodes.Status403Forbidden);

        if (membership.Role < minimum)
        {
            throw new DomainException(
                minimum == ProjectRole.Admin ? "需要项目管理员权限。" : "只读成员无法执行该操作。",
                StatusCodes.Status403Forbidden);
        }

        return (project, membership);
    }

    public async Task<(Issue Issue, ProjectMember Membership)> RequireIssueAsync(
        int issueId,
        int userId,
        ProjectRole minimum = ProjectRole.Viewer,
        CancellationToken cancellationToken = default)
    {
        var issue = await LoadIssueAsync(issueId, cancellationToken)
            ?? throw new DomainException("问题不存在。", StatusCodes.Status404NotFound);

        var membership = await db.ProjectMembers
            .FirstOrDefaultAsync(item => item.ProjectId == issue.ProjectId && item.UserId == userId, cancellationToken)
            ?? throw new DomainException("你不是该项目成员。", StatusCodes.Status403Forbidden);

        if (membership.Role < minimum)
        {
            throw new DomainException(
                minimum == ProjectRole.Admin ? "需要项目管理员权限。" : "只读成员无法执行该操作。",
                StatusCodes.Status403Forbidden);
        }

        return (issue, membership);
    }

    public Task<Issue?> LoadIssueAsync(int issueId, CancellationToken cancellationToken) =>
        IssuesWithDetails()
            .FirstOrDefaultAsync(issue => issue.Id == issueId, cancellationToken);

    /// <summary>按 "PROJECT-123" 形式的问题 key 加载，数字是项目内序号而非全局 Id。</summary>
    public async Task<Issue?> LoadIssueByKeyAsync(string issueKey, CancellationToken cancellationToken)
    {
        var normalized = (issueKey ?? string.Empty).Trim();
        var separator = normalized.LastIndexOf('-');
        if (separator <= 0 || separator == normalized.Length - 1) return null;

        var projectKey = normalized[..separator].ToUpperInvariant();
        if (!int.TryParse(normalized[(separator + 1)..], out var number) || number <= 0) return null;

        return await IssuesWithDetails()
            .FirstOrDefaultAsync(
                issue => issue.Project!.Key == projectKey && issue.Number == number,
                cancellationToken);
    }

    private IQueryable<Issue> IssuesWithDetails() =>
        db.Issues
            .Include(issue => issue.Project)
            .Include(issue => issue.Column)
            .Include(issue => issue.Sprint)
            .Include(issue => issue.Assignee)
            .Include(issue => issue.Reporter)
            .Include(issue => issue.Comments).ThenInclude(comment => comment.Author)
            .Include(issue => issue.Attachments).ThenInclude(attachment => attachment.Uploader);

    public async Task EnsureMemberAsync(int projectId, int userId, CancellationToken cancellationToken)
    {
        if (!await db.ProjectMembers.AnyAsync(item => item.ProjectId == projectId && item.UserId == userId, cancellationToken))
            throw new DomainException("指派对象必须是项目成员。", StatusCodes.Status400BadRequest);
    }
}
