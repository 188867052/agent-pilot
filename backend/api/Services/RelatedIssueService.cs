using System.Collections.Concurrent;
using System.Linq.Expressions;
using System.Text.RegularExpressions;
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
    ILogger<RelatedIssueService>? logger = null,
    IAppCache? cache = null)
{
    public const int DefaultPageSize = 5;
    public const int MaxPageSize = 50;
    public const int DefaultCandidatePageSize = 10;
    private const int MaxCachedKeyPatterns = 64;

    /// <summary>AP-360：依赖类型与方向常量（前端据 LinkType/LinkDirection 展示「本工单依赖谁」「谁依赖本工单」）。</summary>
    public const string DependencyLinkType = "Dependency";
    public const string LinkDirectionOutgoing = "Outgoing";
    public const string LinkDirectionIncoming = "Incoming";

    /// <summary>AP-315：缓存按工单 key 编译的正则，避免每次查询相关工单都重新编译。</summary>
    private static readonly ConcurrentDictionary<string, Regex> ReferencePatterns = new(StringComparer.OrdinalIgnoreCase);

    private sealed class RelatedIssueProjectionRow
    {
        public int Id { get; set; }
        public string Key { get; set; } = string.Empty;
        public string Title { get; set; } = string.Empty;
        public string ProjectName { get; set; } = string.Empty;
        public ColumnCategory Category { get; set; }
        public string ColumnName { get; set; } = string.Empty;
        public string? Description { get; set; }
        public DateTime UpdatedAtUtc { get; set; }
    }

    /// <summary>AP-315：描述与评论两类引用查询共用同一份 DTO 投影，避免重复维护映射表达式。</summary>
    private static readonly Expression<Func<Issue, RelatedIssueProjectionRow>> IssueProjection = item => new RelatedIssueProjectionRow
    {
        Id = item.Id,
        Key = item.Project!.Key + "-" + item.Number.ToString(),
        Title = item.Title,
        ProjectName = item.Project.Name,
        Category = item.Column!.Category,
        ColumnName = item.Column.Name,
        Description = item.Description,
        UpdatedAtUtc = item.UpdatedAtUtc
    };

    private static Regex GetReferencePattern(string key)
    {
        var pattern = ReferencePatterns.GetOrAdd(key, static k => new Regex(
            $@"(?<![A-Za-z0-9]){Regex.Escape(k)}(?![0-9])",
            RegexOptions.IgnoreCase | RegexOptions.CultureInvariant | RegexOptions.Compiled));
        if (ReferencePatterns.Count > MaxCachedKeyPatterns) ReferencePatterns.Clear();
        return pattern;
    }

    private static RelatedIssueDto ToReferenceDto(RelatedIssueProjectionRow row) => new(
        row.Id, row.Key, row.Title, row.ProjectName, row.Category, row.ColumnName, IsReference: true);

    private static bool IsDependency(string? linkType)
        => string.Equals(linkType ?? string.Empty, DependencyLinkType, StringComparison.OrdinalIgnoreCase);

    // 同一对方只展示一条关联时的优先级：出向依赖 > 入向依赖 > 相关。
    private static int LinkRank(string? linkType, string? direction)
        => IsDependency(linkType)
            ? (string.Equals(direction, LinkDirectionOutgoing, StringComparison.Ordinal) ? 2 : 1)
            : 0;

    public async Task<PagedResult<RelatedIssueDto>> ListAsync(
        int issueId,
        int userId,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Auth);

        var size = NormalizePageSize(pageSize, DefaultPageSize);

        // 手动建立的「相关工单」关系（Related 对称双写；AP-360：Dependency 单向，IssueId 为依赖方）。
        var linkRows = await db.IssueLinks.AsNoTracking()
            .Where(link => link.IssueId == issueId || link.RelatedIssueId == issueId)
            .OrderBy(link => link.Id)
            .Select(link => new { link.IssueId, link.RelatedIssueId, link.LinkType })
            .ToListAsync(cancellationToken);
        // AP-360：按对方工单聚合，Dependency 按行方向区分 Outgoing（本工单依赖谁）/ Incoming（谁依赖本工单）。
        // 兼容增量发布期间的存量双写：同一对方若同时有出向与入向 Dependency，出向优先（与归一脚本保留 Id 较小行一致）。
        var linkedIds = new List<int>();
        var links = new Dictionary<int, (string LinkType, string? Direction)>();
        foreach (var link in linkRows)
        {
            var otherId = link.IssueId == issueId ? link.RelatedIssueId : link.IssueId;
            if (otherId == issueId) continue;
            var isDependency = IsDependency(link.LinkType);
            string? direction = isDependency
                ? (link.IssueId == issueId ? LinkDirectionOutgoing : LinkDirectionIncoming)
                : null;
            if (!links.TryGetValue(otherId, out var existingLink))
            {
                links[otherId] = (isDependency ? DependencyLinkType : link.LinkType, direction);
                linkedIds.Add(otherId);
            }
            else if (LinkRank(isDependency ? DependencyLinkType : link.LinkType, direction) > LinkRank(existingLink.LinkType, existingLink.Direction))
            {
                links[otherId] = (isDependency ? DependencyLinkType : link.LinkType, direction);
            }
        }

        var linkedIssues = linkedIds.Count == 0
            ? new List<RelatedIssueDto>()
            : await db.Issues.AsNoTracking()
                .Where(item => linkedIds.Contains(item.Id))
                .Select(item => new RelatedIssueDto(
                    item.Id,
                    item.Project!.Key + "-" + item.Number.ToString(),
                    item.Title,
                    item.Project.Name,
                    item.Column!.Category,
                    item.Column.Name))
                .ToListAsync(cancellationToken);
        var linkedById = linkedIssues.ToDictionary(item => item.Id);
        var combined = linkedIds.Where(linkedById.ContainsKey).Select(id =>
            links.TryGetValue(id, out var link)
                ? linkedById[id] with { LinkType = link.LinkType, LinkDirection = link.Direction }
                : linkedById[id]).ToList();

        // AP-318：一次取出当前用户可见项目集合，替代描述/评论查询中逐行的 ProjectMembers 相关子查询。
        var visibleProjectIds = await db.ProjectMembers.AsNoTracking()
            .Where(member => member.UserId == userId)
            .Select(member => member.ProjectId)
            .Distinct()
            .ToListAsync(cancellationToken);

        // 被其他工单引用（描述 / 评论 / 相关工单里出现本工单 key）也并入列表，只读展示。
        var key = $"{issue.Project!.Key}-{issue.Number}";
        var excludeIds = combined.Select(item => item.Id).ToHashSet();
        combined.AddRange(await ResolveReferencesAsync(
            issueId, key, visibleProjectIds, excludeIds, cancellationToken));

        var total = combined.Count;
        var totalPages = Paging.TotalPages(total, size);
        var current = Math.Min(Math.Max(1, page), totalPages);
        var items = combined.Skip(Paging.Skip(current, size)).Take(size).ToList();

        return new PagedResult<RelatedIssueDto>(items, current, size, total, totalPages);
    }

    /// <summary>查找描述或评论中提及本工单 key 的其他工单（排除已手动关联的工单）。</summary>
    private async Task<List<RelatedIssueDto>> ResolveReferencesAsync(
        int issueId,
        string key,
        List<int> visibleProjectIds,
        HashSet<int> excludeIds,
        CancellationToken cancellationToken)
    {
        var pattern = GetReferencePattern(key);
        var results = new Dictionary<int, RelatedIssueDto>();

        // 1) 描述中提及：先用 LIKE 缩小范围，再用正则校验完整 key，避免 AP-22 误匹配 AP-220。
        var descriptionRows = await db.Issues.AsNoTracking()
            .Where(item => item.Id != issueId
                && !excludeIds.Contains(item.Id)
                && visibleProjectIds.Contains(item.ProjectId)
                && item.Description != null
                && item.Description.Contains(key))
            .OrderByDescending(item => item.UpdatedAtUtc)
            .ThenByDescending(item => item.Id)
            .Select(IssueProjection)
            .ToListAsync(cancellationToken);

        foreach (var row in descriptionRows)
        {
            if (pattern.IsMatch(row.Description ?? string.Empty))
                results[row.Id] = ToReferenceDto(row);
        }

        // 2) 评论中提及：按评论正文过滤出命中的工单。
        var commentRows = await db.Comments.AsNoTracking()
            .Where(comment => comment.IssueId != issueId
                && !excludeIds.Contains(comment.IssueId)
                && visibleProjectIds.Contains(comment.Issue!.ProjectId)
                && comment.Body.Contains(key))
            .Select(comment => new { comment.IssueId, comment.Body })
            .ToListAsync(cancellationToken);

        var commentIssueIds = commentRows
            .Where(row => pattern.IsMatch(row.Body))
            .Select(row => row.IssueId)
            .Distinct()
            .Where(id => !results.ContainsKey(id) && !excludeIds.Contains(id))
            .ToList();

        if (commentIssueIds.Count > 0)
        {
            var commentIssues = await db.Issues.AsNoTracking()
                .Where(item => commentIssueIds.Contains(item.Id))
                .OrderByDescending(item => item.UpdatedAtUtc)
                .ThenByDescending(item => item.Id)
                .Select(IssueProjection)
                .ToListAsync(cancellationToken);
            foreach (var row in commentIssues) results[row.Id] = ToReferenceDto(row);
        }

        return results.Values.ToList();
    }

    public async Task<RelatedIssueDto> AddAsync(
        int issueId,
        int userId,
        int relatedIssueId,
        CancellationToken cancellationToken,
        string? linkType = null)
    {
        await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Auth);
        if (relatedIssueId == issueId)
            throw new DomainException("不能把问题关联到自己。", StatusCodes.Status400BadRequest);
        // AP-321：关联类型归一化，仅允许 Related / Dependency（依赖）。
        var normalizedType = (linkType ?? "Related").Trim();
        if (normalizedType.Equals("依赖", StringComparison.OrdinalIgnoreCase) ||
            normalizedType.Equals("dependency", StringComparison.OrdinalIgnoreCase))
            normalizedType = "Dependency";
        else if (!normalizedType.Equals("Related", StringComparison.OrdinalIgnoreCase) &&
                 !normalizedType.Equals("相关", StringComparison.OrdinalIgnoreCase))
            throw new DomainException("关联类型仅支持「相关」或「依赖」。", StatusCodes.Status400BadRequest);
        if (normalizedType.Equals("相关", StringComparison.OrdinalIgnoreCase)) normalizedType = "Related";

        // 目标问题必须存在且当前用户至少是只读成员，防止跨项目越权建立关联。
        var (target, _) = await access.RequireIssueAsync(
            relatedIssueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Auth);

        var existing = await db.IssueLinks
            .Where(link => (link.IssueId == issueId && link.RelatedIssueId == relatedIssueId)
                        || (link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
            .ToListAsync(cancellationToken);

        var now = DateTime.UtcNow;
        if (IsDependency(normalizedType))
        {
            // AP-360：Dependency 单向存储，仅写一行「依赖方(issueId) → 被依赖方(relatedIssueId)」。
            var reverseDependency = existing.FirstOrDefault(link =>
                link.IssueId == relatedIssueId && link.RelatedIssueId == issueId && IsDependency(link.LinkType));
            if (reverseDependency is not null)
                throw new DomainException("对方已依赖本工单，不能建立相互依赖。", StatusCodes.Status400BadRequest);

            var forward = existing.FirstOrDefault(link => link.IssueId == issueId && link.RelatedIssueId == relatedIssueId);
            if (forward is null)
            {
                db.IssueLinks.Add(new IssueLink
                {
                    IssueId = issueId,
                    RelatedIssueId = relatedIssueId,
                    LinkType = DependencyLinkType,
                    CreatedById = userId,
                    CreatedAtUtc = now
                });
            }
            else if (!IsDependency(forward.LinkType))
            {
                // 同方向原为 Related（对称双写）：升级为 Dependency；反向的对称重复行一并移除，避免同一对方同时显示两种关系。
                forward.LinkType = DependencyLinkType;
            }
            foreach (var reverse in existing.Where(link => link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
                db.IssueLinks.Remove(reverse);
        }
        else
        {
            // Related 保持对称双写；与已有依赖关系互斥（需先删除依赖再建立相关关联）。
            if (existing.Any(link => IsDependency(link.LinkType)))
                throw new DomainException("已存在依赖关系，请先删除依赖再建立相关关联。", StatusCodes.Status400BadRequest);

            if (!existing.Any(link => link.IssueId == issueId && link.RelatedIssueId == relatedIssueId))
                db.IssueLinks.Add(new IssueLink
                {
                    IssueId = issueId,
                    RelatedIssueId = relatedIssueId,
                    LinkType = normalizedType,
                    CreatedById = userId,
                    CreatedAtUtc = now
                });
            if (!existing.Any(link => link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
                db.IssueLinks.Add(new IssueLink
                {
                    IssueId = relatedIssueId,
                    RelatedIssueId = issueId,
                    LinkType = normalizedType,
                    CreatedById = userId,
                    CreatedAtUtc = now
                });
        }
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
            target.Column.Name,
            LinkType: normalizedType,
            LinkDirection: IsDependency(normalizedType) ? LinkDirectionOutgoing : null);
    }

    /// <summary>删除关联关系（双向成对移除）；两端都已不存在时按幂等成功处理。</summary>
    public async Task RemoveAsync(int issueId, int relatedIssueId, int userId, CancellationToken cancellationToken)
    {
        var (_, projectKey) = await access.RequireIssueTargetAsync(issueId, null, userId, ProjectRole.Member, cancellationToken);
        // AP-381：Dependency 为单向关系（A→B），删除侧与写入侧对称收紧：
        // 仅依赖发起方 A 或项目 Admin 可撤掉依赖，被依赖方普通成员不能替 A 删除。
        var links = await db.IssueLinks
            .Where(link => (link.IssueId == issueId && link.RelatedIssueId == relatedIssueId)
                        || (link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
            .ToListAsync(cancellationToken);
        if (links.Any(link => IsDependency(link.LinkType)))
        {
            var isInitiator = links.Any(link => IsDependency(link.LinkType)
                && link.IssueId == issueId && link.RelatedIssueId == relatedIssueId);
            if (!isInitiator)
            {
                // 项目 Admin 指依赖两端任一项目的 Admin（跨项目依赖时发起方或被依赖方项目的 Admin 均可介入）。
                var (_, membership) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Auth);
                var (_, otherMembership) = await access.RequireIssueAsync(relatedIssueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Auth);
                if (membership.Role != ProjectRole.Admin && otherMembership.Role != ProjectRole.Admin)
                    throw new DomainException("只有依赖发起方或项目 Admin 可以删除依赖关系。", StatusCodes.Status403Forbidden);
            }
        }
        await db.IssueLinks
            .Where(link => (link.IssueId == issueId && link.RelatedIssueId == relatedIssueId)
                        || (link.IssueId == relatedIssueId && link.RelatedIssueId == issueId))
            .ExecuteDeleteAsync(cancellationToken);
        // AP-224 返工：相关工单删除走 ExecuteDelete 不经过 SaveChanges，需手动失效该项目读缓存。
        if (cache is not null) await cache.BumpScopesAsync([CacheScopes.Project(projectKey)]);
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
        await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Auth);

        var size = NormalizePageSize(pageSize, DefaultCandidatePageSize);
        var query = db.Issues.AsNoTracking()
            .Where(issue => issue.Id != issueId
                // AP-360：候选同时排除「本工单 → 对方」与「对方 → 本工单」的关联（含依赖双向），避免无效添加。
                && !db.IssueLinks.Any(link =>
                    (link.IssueId == issueId && link.RelatedIssueId == issue.Id)
                    || (link.IssueId == issue.Id && link.RelatedIssueId == issueId))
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
        var totalPages = Paging.TotalPages(total, size);
        var current = Math.Min(Math.Max(1, page), totalPages);

        var items = await ordered
            .Skip(Paging.Skip(current, size))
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
