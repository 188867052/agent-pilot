using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-227：问题详情页「相关工单」——展示在附件下方、评论上方，支持分页、添加与删除；
/// 添加弹窗按标题 / 工单 key 搜索当前用户可见的项目。关系对称存储，任一端删除都会成对清除。
/// </summary>
public sealed class RelatedIssueService(
    AppDbContext db,
    ProjectAccessService access,
    ILogger<RelatedIssueService>? logger = null)
{
    public const int DefaultPageSize = 5;
    public const int MaxPageSize = 50;
    public const int DefaultCandidatePageSize = 10;

    public async Task<PagedResult<RelatedIssueDto>> ListAsync(
        int issueId,
        int userId,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Light);

        var size = NormalizePageSize(pageSize, DefaultPageSize);
        var query = db.IssueLinks.AsNoTracking()
            .Where(link => link.IssueId == issueId)
            .OrderBy(link => link.Id);
        var total = await query.CountAsync(cancellationToken);
        var totalPages = Math.Max(1, (int)Math.Ceiling(total / (double)size));
        var current = Math.Min(page < 1 ? 1 : page, totalPages);

        var items = await query
            .Skip((current - 1) * size)
            .Take(size)
            .Select(link => new RelatedIssueDto(
                link.RelatedIssueId,
                link.RelatedIssue!.Project!.Key + "-" + link.RelatedIssue.Number.ToString(),
                link.RelatedIssue.Title,
                link.RelatedIssue.Project.Name,
                link.RelatedIssue.Column!.Category,
                link.RelatedIssue.Column.Name))
            .ToListAsync(cancellationToken);

        return new PagedResult<RelatedIssueDto>(items, current, size, total, totalPages);
    }

    public async Task<RelatedIssueDto> AddAsync(
        int issueId,
        int userId,
        int relatedIssueId,
        CancellationToken cancellationToken)
    {
        await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Light);
        if (relatedIssueId == issueId)
            throw new DomainException("不能把问题关联到自己。", StatusCodes.Status400BadRequest);

        // 目标问题必须存在且当前用户至少是只读成员，防止跨项目越权建立关联。
        var (target, _) = await access.RequireIssueAsync(
            relatedIssueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Light);

        var existing = await db.IssueLinks
            .Where(link => (link.IssueId == issueId && link.RelatedIssueId == relatedIssueId)
                        || (link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
            .Select(link => new { link.IssueId, link.RelatedIssueId })
            .ToListAsync(cancellationToken);

        var now = DateTime.UtcNow;
        if (!existing.Any(link => link.IssueId == issueId && link.RelatedIssueId == relatedIssueId))
            db.IssueLinks.Add(new IssueLink
            {
                IssueId = issueId,
                RelatedIssueId = relatedIssueId,
                CreatedById = userId,
                CreatedAtUtc = now
            });
        if (!existing.Any(link => link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
            db.IssueLinks.Add(new IssueLink
            {
                IssueId = relatedIssueId,
                RelatedIssueId = issueId,
                CreatedById = userId,
                CreatedAtUtc = now
            });
        await db.SaveChangesAsync(cancellationToken);

        logger?.LogInformation(
            "Business event: IssueRelated {IssueId} -> {RelatedIssueId} actor={UserId}",
            issueId, relatedIssueId, userId);
        return new RelatedIssueDto(
            target.Id,
            $"{target.Project!.Key}-{target.Number}",
            target.Title,
            target.Project.Name,
            target.Column!.Category,
            target.Column.Name);
    }

    /// <summary>删除关联关系（双向成对移除）；两端都已不存在时按幂等成功处理。</summary>
    public async Task RemoveAsync(int issueId, int relatedIssueId, int userId, CancellationToken cancellationToken)
    {
        await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Light);
        await db.IssueLinks
            .Where(link => (link.IssueId == issueId && link.RelatedIssueId == relatedIssueId)
                        || (link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
            .ExecuteDeleteAsync(cancellationToken);
    }

    /// <summary>添加弹窗的候选搜索：只返回当前用户有权限的项目里的问题，排除自身与已关联项。</summary>
    public async Task<PagedResult<RelatedIssueDto>> SearchCandidatesAsync(
        int issueId,
        int userId,
        string? search,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Light);

        var size = NormalizePageSize(pageSize, DefaultCandidatePageSize);
        var query = db.Issues.AsNoTracking()
            .Where(issue => issue.Id != issueId
                && !db.IssueLinks.Any(link => link.IssueId == issueId && link.RelatedIssueId == issue.Id)
                && db.ProjectMembers.Any(member => member.ProjectId == issue.ProjectId && member.UserId == userId));

        var term = search?.Trim() ?? string.Empty;
        if (term.Length > 0)
        {
            var keyPrefix = term.ToUpperInvariant();
            var dash = term.IndexOf('-');
            if (dash > 0 && int.TryParse(term[(dash + 1)..], out var number))
            {
                var projectKey = term[..dash].ToUpperInvariant();
                query = query.Where(issue => issue.Title.Contains(term)
                    || (issue.Project!.Key == projectKey && issue.Number == number));
            }
            else if (dash > 0)
            {
                var projectKey = term[..dash].ToUpperInvariant();
                query = query.Where(issue => issue.Title.Contains(term) || issue.Project!.Key.StartsWith(projectKey));
            }
            else
            {
                query = query.Where(issue => issue.Title.Contains(term) || issue.Project!.Key.StartsWith(keyPrefix));
            }
        }

        var ordered = query
            .OrderByDescending(issue => issue.UpdatedAtUtc)
            .ThenByDescending(issue => issue.Id);
        var total = await ordered.CountAsync(cancellationToken);
        var totalPages = Math.Max(1, (int)Math.Ceiling(total / (double)size));
        var current = Math.Min(page < 1 ? 1 : page, totalPages);

        var items = await ordered
            .Skip((current - 1) * size)
            .Take(size)
            .Select(issue => new RelatedIssueDto(
                issue.Id,
                issue.Project!.Key + "-" + issue.Number.ToString(),
                issue.Title,
                issue.Project.Name,
                issue.Column!.Category,
                issue.Column.Name))
            .ToListAsync(cancellationToken);

        return new PagedResult<RelatedIssueDto>(items, current, size, total, totalPages);
    }

    private static int NormalizePageSize(int pageSize, int defaultSize)
        => pageSize < 1 || pageSize > MaxPageSize ? defaultSize : pageSize;
}
