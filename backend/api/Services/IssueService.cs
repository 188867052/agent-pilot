using System.Globalization;
using AutoMapper;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Mapping;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Services;

/// <summary>
/// 问题创建 / 编辑 / 删除 / 拖拽排序。拖拽用 Rank（REAL）+ 相邻两条取中点，
/// 比“整列重排”少写库，也不会因为并发拖动把顺序打乱。
/// </summary>
public sealed class IssueService(
    AppDbContext db,
    ProjectAccessService access,
    IMapper mapper,
    IOptions<AgentPilotOptions>? options = null,
    ILogger<IssueService>? logger = null,
    IAppCache? cache = null)
{
    private readonly AgentPilotOptions _runtime = options?.Value ?? new AgentPilotOptions();
    private readonly ILogger<IssueService>? _logger = logger;
    private double RankStep => _runtime.RankStep;

    public async Task<IReadOnlyList<IssueSummaryDto>> QueryAsync(
        string projectKey,
        int userId,
        IssueQuery query,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        var issues = BuildFilteredQuery(project, query);

        issues = ApplyOrdering(issues, query.Sort);

        // 多取一条判断是否超限，避免把整个项目一次性加载进内存。
        var limit = Math.Max(1, _runtime.MaxIssuesPerQuery);
        var rows = await issues.Select(IssueProjection.Summary)
            .Take(limit + 1)
            .ToListAsync(cancellationToken);
        if (rows.Count > limit)
            throw new DomainException(
                $"查询结果超过 {limit} 条，请增加筛选条件后重试。",
                StatusCodes.Status400BadRequest);

        return string.Equals(query.Sort, "priority", StringComparison.OrdinalIgnoreCase)
            ? rows.OrderByDescending(issue => issue.Priority).ThenByDescending(issue => issue.UpdatedAtUtc).ToList()
            : rows;
    }

    /// <summary>
    /// AP-240：数据库侧分页查询——先 COUNT 再在数据库侧 Skip/Take，避免 MCP list_issues 等场景
    /// 先把全部匹配行物化进内存再切片。筛选与排序语义与 <see cref="QueryAsync" /> 完全一致。
    /// </summary>
    public async Task<(int Total, IReadOnlyList<IssueSummaryDto> Items)> QueryPageAsync(
        string projectKey,
        int userId,
        IssueQuery query,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        var issues = BuildFilteredQuery(project, query);
        var limit = Math.Max(1, _runtime.MaxIssuesPerQuery);
        var total = await issues.CountAsync(cancellationToken);
        if (total > limit)
            throw new DomainException(
                $"查询结果超过 {limit} 条，请增加筛选条件后重试。",
                StatusCodes.Status400BadRequest);

        // AP-277：分页归一化走公共 Paging（工单列表每页上限 200）。
        var (current, size) = Paging.Normalize(page, pageSize, 200);
        var items = await ApplyOrdering(issues, query.Sort)
            .Skip(Paging.Skip(current, size))
            .Take(size)
            .Select(IssueProjection.Summary)
            .ToListAsync(cancellationToken);
        return (total, items);
    }

    private IQueryable<Issue> BuildFilteredQuery(Project project, IssueQuery query)
    {
        var issues = db.Issues.AsNoTracking().Where(issue => issue.ProjectId == project.Id);

        if (!string.IsNullOrWhiteSpace(query.Search))
        {
            var term = query.Search.Trim();
            // AP-97: 搜索同时匹配标题、描述与评论正文。
            issues = issues.Where(issue => issue.Title.Contains(term) ||
                                           (issue.Description != null && issue.Description.Contains(term)) ||
                                           issue.Comments.Any(comment => comment.Body.Contains(term)));
        }

        // 多选参数与旧的单值参数取并集：新前端传 types=Task,Story，旧链接仍可用 type=Task。
        var types = QueryValueParser.ParseEnumList<IssueType>(query.Types);
        if (query.Type is IssueType type) types.Add(type);
        if (types.Count > 0) issues = issues.Where(issue => types.Contains(issue.Type));

        var priorities = QueryValueParser.ParseEnumList<IssuePriority>(query.Priorities);
        if (query.Priority is IssuePriority priority) priorities.Add(priority);
        if (priorities.Count > 0) issues = issues.Where(issue => priorities.Contains(issue.Priority));

        var columnIds = QueryValueParser.ParseIdList(query.ColumnIds);
        if (query.ColumnId is int columnId) columnIds.Add(columnId);
        if (columnIds.Count > 0) issues = issues.Where(issue => columnIds.Contains(issue.ColumnId));

        var sprintIds = QueryValueParser.ParseIdList(query.SprintIds);
        if (query.SprintId is int sprintId) sprintIds.Add(sprintId);
        if (sprintIds.Count > 0) issues = issues.Where(issue => issue.SprintId != null && sprintIds.Contains(issue.SprintId.Value));

        var assigneeIds = QueryValueParser.ParseIdList(query.AssigneeIds);
        if (query.AssigneeId is int assigneeId) assigneeIds.Add(assigneeId);
        if (assigneeIds.Count > 0) issues = issues.Where(issue => issue.AssigneeId != null && assigneeIds.Contains(issue.AssigneeId.Value));
        if (query.Unassigned == true)
            issues = issues.Where(issue => issue.AssigneeId == null);
        if (query.Backlog == true)
            issues = issues.Where(issue => issue.SprintId == null);

        // AP-207 打回：新建 From / To 日期范围过滤器（UTC 日，含首尾两天），兼容旧 CreatedDate 单日参数。
        // AP-238：dateType=updated 时 From / To 改为按更新时间 UpdatedAtUtc 过滤，缺省仍按创建时间。
        var filterByUpdated = string.Equals(query.DateType, "updated", StringComparison.OrdinalIgnoreCase);
        if (!string.IsNullOrWhiteSpace(query.From) &&
            DateOnly.TryParse(query.From, CultureInfo.InvariantCulture, DateTimeStyles.None, out var fromDay))
        {
            var fromUtc = fromDay.ToDateTime(TimeOnly.MinValue);
            issues = filterByUpdated
                ? issues.Where(issue => issue.UpdatedAtUtc >= fromUtc)
                : issues.Where(issue => issue.CreatedAtUtc >= fromUtc);
        }
        if (!string.IsNullOrWhiteSpace(query.To) &&
            DateOnly.TryParse(query.To, CultureInfo.InvariantCulture, DateTimeStyles.None, out var toDay))
        {
            var toUtcExclusive = toDay.AddDays(1).ToDateTime(TimeOnly.MinValue);
            issues = filterByUpdated
                ? issues.Where(issue => issue.UpdatedAtUtc < toUtcExclusive)
                : issues.Where(issue => issue.CreatedAtUtc < toUtcExclusive);
        }
        if (!string.IsNullOrWhiteSpace(query.CreatedDate) &&
            DateOnly.TryParse(query.CreatedDate, CultureInfo.InvariantCulture, DateTimeStyles.None, out var createdDay))
        {
            var createdFrom = createdDay.ToDateTime(TimeOnly.MinValue);
            var createdTo = createdFrom.AddDays(1);
            issues = issues.Where(issue => issue.CreatedAtUtc >= createdFrom && issue.CreatedAtUtc < createdTo);
        }

        return issues;
    }

    private static IQueryable<Issue> ApplyOrdering(IQueryable<Issue> issues, string? sort) => sort switch
    {
        "updated" => issues.OrderByDescending(issue => issue.UpdatedAtUtc),
        "created" => issues.OrderByDescending(issue => issue.CreatedAtUtc),
        "priority" => issues.OrderByDescending(issue => issue.Priority).ThenByDescending(issue => issue.UpdatedAtUtc),
        _ => issues.OrderBy(issue => issue.Rank)
    };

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
        var title = RequireTitle(request.Title);

        var column = await ResolveColumnAsync(project, request.ColumnId, cancellationToken);
        var sprintId = await ResolveSprintIdAsync(project.Id, request.SprintId, cancellationToken);

        await ValidateAssigneeAsync(project.Id, request.AssigneeId, cancellationToken);
        ValidateStoryPoints(request.StoryPoints);

        var now = DateTime.UtcNow;
        var number = (await db.Issues
            .Where(issue => issue.ProjectId == project.Id)
            .MaxAsync(issue => (int?)issue.Number, cancellationToken) ?? 0) + 1;

        var issue = new Issue
        {
            ProjectId = project.Id,
            Number = number,
            Title = title,
            Description = RichTextSanitizer.SanitizeDescription(request.Description),
            Type = request.Type ?? IssueType.Task,
            Priority = request.Priority ?? IssuePriority.Medium,
            ColumnId = column.Id,
            SprintId = sprintId,
            AssigneeId = request.AssigneeId,
            ReporterId = userId,
            Rank = await NextRankAsync(column.Id, null, cancellationToken),
            StoryPoints = request.StoryPoints,
            DueDate = request.DueDate,
            // AP-177: 未显式指定 autoExecute 时跟随项目配置（自动 merge 代码并部署）。
            AutoExecute = request.AutoExecute ?? project.AutoMergeAndDeploy,
            // AP-345：工单级需求/总结文档链接，只接受 HTTP/HTTPS 绝对地址。
            DocumentationUrl = ValidateDocumentationUrl(request.DocumentationUrl),
            RequirementDocument = ValidateRequirementDocument(request.RequirementDocument),
            CreatedAtUtc = now,
            UpdatedAtUtc = now,
            CompletedAtUtc = column.Category.IsDone() ? now : null
        };

        db.Issues.Add(issue);
        await db.SaveChangesAsync(cancellationToken);
        _logger?.LogInformation(
            "Business event: IssueCreated {IssueKey} project={ProjectKey} actor={UserId}",
            $"{project.Key}-{issue.Number}", project.Key, userId);

        return await GetAsync(issue.Id, userId, cancellationToken);
    }

    /// <summary>整单替换语义：前端编辑弹窗每次都提交完整字段，null 表示清空。</summary>
    public async Task<IssueDetailDto> UpdateAsync(
        int issueId,
        int userId,
        UpdateIssueRequest request,
        CancellationToken cancellationToken)
    {
        // 编辑需要写回字段并记变更历史，必须跟踪；附件与编辑无关，用 Light 跳过。
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Light, track: true);
        var project = issue.Project!;

        // 变更历史：在改动前拍一份快照，保存后逐字段 diff 写历史。
        // 导航属性在改外键后不会自动刷新，因此新值只查显示名、不写回导航，避免 EF 跟踪冲突。
        var before = SnapshotForHistory(issue, project.Name, issue.Assignee?.DisplayName, issue.Sprint?.Name, issue.Column?.Name);
        // 默认沿用原显示名；只有对应外键真的变化时才替换，避免未改字段被记成变更。
        string? newAssigneeName = issue.Assignee?.DisplayName;
        string? newSprintName = issue.Sprint?.Name;
        string? newColumnName = issue.Column?.Name;
        string newProjectName = project.Name;

        // AP-212：编辑弹窗可把工单移到另一个项目。先按目标项目鉴权，重取项目内序号并落到目标项目的列；
        // 原项目的迭代 / 负责人不属于新项目，按请求值归一化（在目标项目仍可用则保留，否则清空）。
        var targetKey = TextValue.OrNull(request.TargetProjectKey);
        var migrated = targetKey is not null && !string.Equals(targetKey, project.Key, StringComparison.OrdinalIgnoreCase);
        int? effectiveAssigneeId = request.AssigneeId;
        int? effectiveSprintId = request.SprintId;
        int? effectiveColumnId = request.ColumnId;
        if (migrated)
        {
            var (targetProject, _) = await access.RequireProjectAsync(targetKey!, userId, ProjectRole.Member, cancellationToken);
            var nextNumber = (await db.Issues
                .Where(item => item.ProjectId == targetProject.Id)
                .MaxAsync(item => (int?)item.Number, cancellationToken) ?? 0) + 1;
            var landingColumn = (effectiveColumnId is int wantedColumnId
                ? await db.BoardColumns.FirstOrDefaultAsync(
                    item => item.Id == wantedColumnId && item.ProjectId == targetProject.Id, cancellationToken)
                : null) ?? await ResolveColumnAsync(targetProject, null, cancellationToken);

            issue.ProjectId = targetProject.Id;
            issue.Number = nextNumber;
            issue.ColumnId = landingColumn.Id;
            issue.Rank = await NextRankAsync(landingColumn.Id, issue.Id, cancellationToken);
            ApplyCompletion(issue, landingColumn, DateTime.UtcNow);

            if (effectiveAssigneeId is int assigneeCandidate &&
                !await db.ProjectMembers.AnyAsync(
                    item => item.ProjectId == targetProject.Id && item.UserId == assigneeCandidate, cancellationToken))
                effectiveAssigneeId = null;
            if (effectiveSprintId is int sprintCandidate &&
                !await db.Sprints.AnyAsync(
                    item => item.Id == sprintCandidate && item.ProjectId == targetProject.Id && item.State != SprintState.Completed, cancellationToken))
                effectiveSprintId = null;

            effectiveColumnId = landingColumn.Id;
            newProjectName = targetProject.Name;
            newColumnName = landingColumn.Name;
            project = targetProject;
        }

        if (request.Title is not null)
            issue.Title = RequireTitle(request.Title);

        if (request.Description is not null)
            issue.Description = RichTextSanitizer.SanitizeDescription(request.Description);
        if (request.Type is IssueType type)
            issue.Type = type;
        if (request.Priority is IssuePriority priority)
            issue.Priority = priority;

        await ValidateAssigneeAsync(project.Id, effectiveAssigneeId, cancellationToken);
        issue.AssigneeId = effectiveAssigneeId;
        newAssigneeName = issue.AssigneeId is int resolvedAssigneeId
            ? await db.Users.AsNoTracking()
                .Where(item => item.Id == resolvedAssigneeId)
                .Select(item => item.DisplayName)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        ValidateStoryPoints(request.StoryPoints);
        issue.StoryPoints = request.StoryPoints;
        issue.DueDate = request.DueDate;
        if (request.AutoExecute is bool autoExecute)
            issue.AutoExecute = autoExecute;
        // AP-345：null = 本次未携带该字段（保持不变）；空字符串 = 显式清空。
        if (request.DocumentationUrl is not null)
            issue.DocumentationUrl = ValidateDocumentationUrl(request.DocumentationUrl);
        if (request.RequirementDocument is not null)
            issue.RequirementDocument = ValidateRequirementDocument(request.RequirementDocument);
        issue.SprintId = await ResolveSprintIdAsync(project.Id, effectiveSprintId, cancellationToken);
        newSprintName = issue.SprintId is int resolvedSprintId
            ? await db.Sprints.AsNoTracking()
                .Where(item => item.Id == resolvedSprintId)
                .Select(item => item.Name)
                .FirstOrDefaultAsync(cancellationToken)
            : null;

        if (effectiveColumnId is int columnId && columnId != issue.ColumnId)
        {
            var column = await ResolveColumnAsync(project, columnId, cancellationToken);
            issue.ColumnId = column.Id;
            newColumnName = column.Name;
            issue.Rank = await NextRankAsync(column.Id, issue.Id, cancellationToken);
            ApplyCompletion(issue, column, DateTime.UtcNow);
        }

        var now = DateTime.UtcNow;
        issue.UpdatedAtUtc = now;
        var after = SnapshotForHistory(issue, newProjectName, newAssigneeName, newSprintName, newColumnName);
        RecordHistory(issue, userId, before, after, now);
        await db.SaveChangesAsync(cancellationToken);
        _logger?.LogInformation(
            "Business event: IssueUpdated {IssueKey} project={ProjectKey} actor={UserId} changedFields={ChangedFields}",
            $"{project.Key}-{issue.Number}", project.Key, userId,
            after.Count(entry => !string.Equals(before[entry.Key], entry.Value, StringComparison.Ordinal)));

        return await GetAsync(issue.Id, userId, cancellationToken);
    }

    /// <summary>AP-326：设置 / 取消 hotfix 标记（仅项目管理员），并记入字段变更历史。</summary>
    public async Task<IssueDetailDto> SetHotfixAsync(
        int issueId,
        int userId,
        bool isHotfix,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Admin, cancellationToken, IssueLoad.Light, track: true);
        var project = issue.Project!;

        var before = SnapshotForHistory(issue, project.Name, issue.Assignee?.DisplayName, issue.Sprint?.Name, issue.Column?.Name);
        var now = DateTime.UtcNow;
        if (issue.IsHotfix != isHotfix)
        {
            issue.IsHotfix = isHotfix;
            issue.UpdatedAtUtc = now;
            var after = SnapshotForHistory(issue, project.Name, issue.Assignee?.DisplayName, issue.Sprint?.Name, issue.Column?.Name);
            RecordHistory(issue, userId, before, after, now);
            await db.SaveChangesAsync(cancellationToken);
        }

        return await GetAsync(issue.Id, userId, cancellationToken);
    }

    /// <summary>分页查询指定问题的字段变更历史（最新在前）。</summary>
    public async Task<PagedResult<IssueHistoryDto>> ListHistoryAsync(
        int issueId,
        int userId,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        // 这里只用于鉴权，变更历史本身另有查询，Auth 足够（AP-315：不再加载评论及作者）。
        await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Auth);

        var current = page < 1 ? 1 : page;
        var maxSize = Math.Max(1, _runtime.MaxHistoryPageSize);
        var size = pageSize < 1 || pageSize > maxSize
            ? Math.Clamp(_runtime.DefaultHistoryPageSize, 1, maxSize)
            : pageSize;
        var query = db.IssueHistories
            .AsNoTracking()
            .Where(item => item.IssueId == issueId)
            .OrderByDescending(item => item.CreatedAtUtc)
            .ThenByDescending(item => item.Id);

        var total = await query.CountAsync(cancellationToken);
        var totalPages = Math.Max(1, (int)Math.Ceiling(total / (double)size));
        current = Math.Min(current, totalPages);

        var rows = await query
            .Skip((current - 1) * size)
            .Take(size)
            .Select(item => new
            {
                item.Id,
                item.Field,
                item.FieldLabel,
                item.OldValue,
                item.NewValue,
                item.CreatedAtUtc,
                item.Actor
            })
            .ToListAsync(cancellationToken);

        var items = rows
            .Select(row => new IssueHistoryDto(
                row.Id, row.Field, row.FieldLabel,
                HtmlToDisplayText(row.OldValue), HtmlToDisplayText(row.NewValue),
                mapper.Map<UserDto>(row.Actor!), row.CreatedAtUtc))
            .ToList();

        return new PagedResult<IssueHistoryDto>(items, current, size, total, totalPages);
    }

    /// <summary>
    /// AP-205：变更历史展示层把富文本源码转为纯文本——img 转「[图片]」、a 保留链接文字、
    /// 剥离其余标签并解码常见实体；数据库原文不动，历史与新记录读出来都是干净文本。
    /// </summary>
    internal static string? HtmlToDisplayText(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return value;
        var text = System.Text.RegularExpressions.Regex.Replace(value, "<img[^>]*/?>", "[图片]",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        text = System.Text.RegularExpressions.Regex.Replace(text, "<br[^>]*/?>", " ",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase);
        text = System.Text.RegularExpressions.Regex.Replace(text, "<a[^>]*>(.*?)</a>", "$1",
            System.Text.RegularExpressions.RegexOptions.IgnoreCase | System.Text.RegularExpressions.RegexOptions.Singleline);
        text = System.Text.RegularExpressions.Regex.Replace(text, "<[^>]+>", " ");
        // 历史快照按长度截断，截断点可能落在标签中间留下未闭合碎片（如 <a target="_blank" rel="noopener n…）
        text = System.Text.RegularExpressions.Regex.Replace(text, "<[^>]*$", "");
        text = text.Replace("&nbsp;", " ").Replace("&lt;", "<").Replace("&gt;", ">")
            .Replace("&quot;", "\"").Replace("&#39;", "'").Replace("&amp;", "&");
        text = System.Text.RegularExpressions.Regex.Replace(text, @"\s+", " ").Trim();
        return text.Length == 0 ? "（空）" : text;
    }

    private Dictionary<string, string?> SnapshotForHistory(
        Issue issue, string? projectName, string? assigneeName, string? sprintName, string? columnName) => new()
        {
            ["title"] = issue.Title,
            ["projectId"] = projectName,
            ["description"] = Truncate(issue.Description),
            ["type"] = issue.Type.ToString(),
            ["priority"] = issue.Priority.ToString(),
            ["columnId"] = columnName,
            ["sprintId"] = sprintName ?? "Backlog",
            ["assigneeId"] = assigneeName ?? "未分配",
            ["storyPoints"] = issue.StoryPoints?.ToString() ?? "—",
            ["dueDate"] = issue.DueDate?.ToString("yyyy-MM-dd") ?? "—",
            ["autoExecute"] = issue.AutoExecute ? "开启" : "关闭",
            ["isHotfix"] = issue.IsHotfix ? "是" : "否",
            ["documentationUrl"] = Truncate(issue.DocumentationUrl),
            ["requirementDocument"] = Truncate(issue.RequirementDocument)
        };

    /// <summary>对比改动前后的显示值，只把真正变化的字段写成历史。</summary>
    private static void RecordHistory(
        Issue issue, int userId, Dictionary<string, string?> before, Dictionary<string, string?> after, DateTime now)
    {
        foreach (var (field, label) in HistoryFieldLabels)
        {
            var oldValue = before[field];
            var newValue = after[field];
            if (string.Equals(oldValue, newValue, StringComparison.Ordinal))
                continue;

            issue.Histories.Add(new IssueHistory
            {
                IssueId = issue.Id,
                ActorId = userId,
                Field = field,
                FieldLabel = label,
                OldValue = oldValue,
                NewValue = newValue,
                CreatedAtUtc = now
            });
        }
    }

    private static readonly (string Field, string Label)[] HistoryFieldLabels =
    [
        ("title", "标题"),
        ("description", "描述"),
        ("type", "类型"),
        ("priority", "优先级"),
        ("projectId", "项目"),
        ("columnId", "状态"),
        ("sprintId", "迭代"),
        ("assigneeId", "负责人"),
        ("storyPoints", "故事点"),
        ("dueDate", "截止日期"),
        ("autoExecute", "自动执行"),
        ("isHotfix", "Hotfix"),
        ("documentationUrl", "需求/总结文档"),
        ("requirementDocument", "需求文档")
    ];

    /// <summary>AP-345：工单文档链接只允许 HTTP/HTTPS 绝对地址（最多 2000 字符），空白视为清除。</summary>
    private static string? ValidateDocumentationUrl(string? raw)
    {
        var url = TextValue.OrNull(raw);
        if (url is not null &&
            (url.Length > 2000 || !Uri.TryCreate(url, UriKind.Absolute, out var uri) || uri.Scheme is not ("http" or "https")))
            throw new DomainException("工单文档链接必须是有效的 HTTP/HTTPS 地址（最多 2000 字符）。");
        return url;
    }

    /// <summary>AP-345：需求文档正文最多 20000 字符，空白视为清空；默认空。</summary>
    private static string? ValidateRequirementDocument(string? raw)
    {
        var text = TextValue.OrNull(raw);
        if (text is not null && text.Length > 20000)
            throw new DomainException("需求文档最多 20000 字符。");
        return text;
    }

    private string? Truncate(string? value)
    {
        if (string.IsNullOrEmpty(value)) return "（空）";
        var length = Math.Max(1, _runtime.HistorySnippetLength);
        return value.Length > length ? value[..length] + "…" : value;
    }

    public async Task<IssueSummaryDto> MoveAsync(
        int issueId,
        int userId,
        MoveIssueRequest request,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Light, track: true);
        var column = await db.BoardColumns
            .FirstOrDefaultAsync(item => item.Id == request.ColumnId && item.ProjectId == issue.ProjectId, cancellationToken)
            ?? throw new DomainException("目标列不存在。", StatusCodes.Status404NotFound);

        // AP-213 方案 A：条件移动（CAS）。Agent 领取工单时传入期望的当前列，服务端用单条带 WHERE ColumnId=期望值
        // 的 UPDATE 原子完成「检查 + 移动」；rows=0 说明工单已被他人移动/领取，直接返回冲突而不是覆盖别人的领取。
        if (request.ExpectedFromColumnId is int expectedFromColumnId)
        {
            var expectedColumn = await db.BoardColumns.AsNoTracking()
                .FirstOrDefaultAsync(item => item.Id == expectedFromColumnId && item.ProjectId == issue.ProjectId, cancellationToken)
                ?? throw new DomainException("期望的当前列不存在。", StatusCodes.Status404NotFound);

            var conditionalRank = await ResolveDropRankAsync(issue, column, request.BeforeIssueId, cancellationToken);
            var conditionalNow = DateTime.UtcNow;
            var conditionalCompletedAt = column.Category.IsDone() ? (issue.CompletedAtUtc ?? conditionalNow) : (DateTime?)null;

            var rows = await db.Issues
                .Where(item => item.Id == issue.Id && item.ColumnId == expectedFromColumnId)
                .ExecuteUpdateAsync(setters => setters
                    .SetProperty(item => item.ColumnId, column.Id)
                    .SetProperty(item => item.Rank, conditionalRank)
                    .SetProperty(item => item.CompletedAtUtc, conditionalCompletedAt)
                    .SetProperty(item => item.UpdatedAtUtc, conditionalNow), cancellationToken);

            if (rows == 0)
            {
                var current = await db.Issues.AsNoTracking()
                    .Where(item => item.Id == issue.Id)
                    .Select(item => new
                    {
                        ColumnName = item.Column != null ? item.Column.Name : "未知",
                        AssigneeName = item.Assignee != null ? item.Assignee.DisplayName : null
                    })
                    .SingleAsync(cancellationToken);
                var assigneeText = string.IsNullOrWhiteSpace(current.AssigneeName) ? "未分配" : current.AssigneeName;
                throw new DomainException(
                    $"工单已被他人领取或移动：当前状态为「{current.ColumnName}」，不再是期望列「{expectedColumn.Name}」（负责人：{assigneeText}），本次移动未执行。请先 get_issue 查看最新状态。",
                    StatusCodes.Status409Conflict);
            }

            // AP-299：条件移动（Agent 的 move_issue / claim 领取）也要进变更历史，操作人=调用者。
            if (!string.Equals(issue.Column?.Name, column.Name, StringComparison.Ordinal))
            {
                db.IssueHistories.Add(new IssueHistory
                {
                    IssueId = issue.Id,
                    ActorId = userId,
                    Field = "columnId",
                    FieldLabel = "状态",
                    OldValue = issue.Column?.Name,
                    NewValue = column.Name,
                    CreatedAtUtc = conditionalNow
                });
                await db.SaveChangesAsync(cancellationToken);
            }

            // AP-224 返工：条件移动走 ExecuteUpdate 不经过 SaveChanges，需手动失效该项目读缓存。
            if (cache is not null) await cache.BumpScopesAsync([CacheScopes.Project(issue.Project!.Key)]);
            return await SummaryAsync(issue.Id, cancellationToken);
        }

        var newRank = await ResolveDropRankAsync(issue, column, request.BeforeIssueId, cancellationToken);
        var previousColumnId = issue.ColumnId;
        var previousColumnName = issue.Column?.Name;

        issue.ColumnId = column.Id;
        issue.Rank = newRank;
        ApplyCompletion(issue, column, DateTime.UtcNow);
        issue.UpdatedAtUtc = DateTime.UtcNow;

        // AP-299：看板拖拽 / 普通移动改状态同样写入变更历史（仅跨列才记，列内排序不记）。
        if (previousColumnId != column.Id)
        {
            issue.Histories.Add(new IssueHistory
            {
                IssueId = issue.Id,
                ActorId = userId,
                Field = "columnId",
                FieldLabel = "状态",
                OldValue = previousColumnName,
                NewValue = column.Name,
                CreatedAtUtc = issue.UpdatedAtUtc
            });
        }

        await db.SaveChangesAsync(cancellationToken);

        return await SummaryAsync(issue.Id, cancellationToken);
    }

    public async Task<IssueSummaryDto> AssignSprintAsync(
        int issueId,
        int userId,
        int? sprintId,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Light, track: true);
        var previousSprintId = issue.SprintId;
        var previousSprintName = issue.Sprint?.Name ?? "Backlog";
        var resolvedSprintId = await ResolveSprintIdAsync(issue.ProjectId, sprintId, cancellationToken);
        issue.SprintId = resolvedSprintId;
        var now = DateTime.UtcNow;
        issue.UpdatedAtUtc = now;

        // AP-299：改迭代同样写入变更历史（含 Agent 通过 MCP 调整迭代）。
        if (previousSprintId != resolvedSprintId)
        {
            var newSprintName = resolvedSprintId is int id
                ? await db.Sprints.AsNoTracking()
                    .Where(item => item.Id == id)
                    .Select(item => item.Name)
                    .FirstOrDefaultAsync(cancellationToken)
                : null;
            issue.Histories.Add(new IssueHistory
            {
                IssueId = issue.Id,
                ActorId = userId,
                Field = "sprintId",
                FieldLabel = "迭代",
                OldValue = previousSprintName,
                NewValue = newSprintName ?? "Backlog",
                CreatedAtUtc = now
            });
        }

        await db.SaveChangesAsync(cancellationToken);
        return await SummaryAsync(issue.Id, cancellationToken);
    }

    public async Task DeleteAsync(int issueId, int userId, CancellationToken cancellationToken)
    {
        // 只需要项目归属来鉴权，Auth + 不跟踪；随后按主键级联删除子表，避免把评论与附件 BLOB 读进内存。
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Auth);
        var issueKey = $"{issue.Project!.Key}-{issue.Number}";

        await access.DeleteIssueCascadeAsync(issueId, cancellationToken);
        // AP-224 返工：级联删除走 ExecuteDelete 不经过 SaveChanges，需手动失效该项目读缓存。
        if (cache is not null) await cache.BumpScopesAsync([CacheScopes.Project(issue.Project!.Key), CacheScopes.Projects]);

        _logger?.LogInformation(
            "Business event: IssueDeleted {IssueKey} actor={UserId}",
            issueKey, userId);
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
        if (column.Category.IsDone())
            issue.CompletedAtUtc ??= now;
        else
            issue.CompletedAtUtc = null;
    }

    private Task<IssueSummaryDto> SummaryAsync(int issueId, CancellationToken cancellationToken) =>
        db.Issues.AsNoTracking()
            .Where(issue => issue.Id == issueId)
            .Select(IssueProjection.Summary)
            .SingleAsync(cancellationToken);

    /// <summary>AP-143: 创建/编辑共用的标题与字段校验，避免两处规则漂移。</summary>
    private static string RequireTitle(string? value)
    {
        var title = (value ?? string.Empty).Trim();
        if (title.Length == 0)
            throw new DomainException("请输入问题标题。");
        return title;
    }

    private static void ValidateStoryPoints(int? storyPoints)
    {
        if (storyPoints is < 0)
            throw new DomainException("故事点不能为负数。");
    }

    private async Task ValidateAssigneeAsync(int projectId, int? assigneeId, CancellationToken cancellationToken)
    {
        if (assigneeId is int id)
            await access.EnsureMemberAsync(projectId, id, cancellationToken);
    }

}
