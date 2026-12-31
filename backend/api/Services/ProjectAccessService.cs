using System.Linq.Expressions;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// 工单加载深度。附件的 <c>Content</c> 是 VARBINARY(MAX)（一张截图就有几百 KB），
/// 一旦 Include 附件导航，数据库就要把这些二进制整页读出来。
/// 因此这里所有加载都不 Include 附件：详情页需要的附件列表由
/// <see cref="LoadIssueAsync" /> 用不含 Content 列的投影补齐（AP-167 API 响应速度优化）。
/// </summary>
public enum IssueLoad
{
    /// <summary>仅鉴权：项目 / 列 / 迭代 / 上报人 / 经办人，不加载评论与附件（AP-315）。</summary>
    Auth,

    /// <summary>项目 / 列 / 迭代 / 上报人 / 经办人 / 评论，不含附件。</summary>
    Light,

    /// <summary>在 <see cref="Light" /> 之上再带附件元数据（文件名、大小、上传者）。</summary>
    Full,
}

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

    /// <summary>
    /// AP-362：Release 日志等只保存项目名称的历史数据按「项目 Key 或项目名称（忽略大小写）」定位项目，
    /// 并按项目角色校验；项目不存在时抛 404。
    /// </summary>
    public async Task<(Project Project, ProjectMember Membership)> RequireProjectByNameAsync(
        string projectNameOrKey,
        int userId,
        ProjectRole minimum = ProjectRole.Viewer,
        CancellationToken cancellationToken = default)
    {
        var normalized = (projectNameOrKey ?? string.Empty).Trim();
        if (normalized.Length == 0)
            throw new DomainException("项目不存在。", StatusCodes.Status404NotFound);
        var upper = normalized.ToUpperInvariant();
        var project = await db.Projects
            .FirstOrDefaultAsync(item => item.Key == upper || item.Name == normalized, cancellationToken)
            ?? throw new DomainException($"项目不存在：{normalized}。", StatusCodes.Status404NotFound);
        var membership = await RequireMembershipAsync(project.Id, userId, cancellationToken);
        EnsureRole(membership, minimum);
        return (project, membership);
    }

    public async Task<(Project Project, ProjectMember Membership)> RequireProjectAsync(
        string projectKey,
        int userId,
        ProjectRole minimum = ProjectRole.Viewer,
        CancellationToken cancellationToken = default)
    {
        var project = await FindProjectAsync(projectKey, cancellationToken);
        var membership = await RequireMembershipAsync(project.Id, userId, cancellationToken);
        EnsureRole(membership, minimum);
        return (project, membership);
    }

    /// <param name="load">加载深度，默认带附件元数据。</param>
    /// <param name="track">
    /// 需要改字段的写操作（编辑、移动、排迭代）必须传 true，否则对实体的修改不会被 SaveChanges 捕获；
    /// 纯读取传 false，走无跟踪快照更快也不会误写。
    /// </param>
    public async Task<(Issue Issue, ProjectMember Membership)> RequireIssueAsync(
        int issueId,
        int userId,
        ProjectRole minimum = ProjectRole.Viewer,
        CancellationToken cancellationToken = default,
        IssueLoad load = IssueLoad.Full,
        bool track = false)
    {
        var issue = await LoadIssueAsync(issueId, cancellationToken, load, track)
            ?? throw new DomainException("问题不存在。", StatusCodes.Status404NotFound);

        var membership = await RequireMembershipAsync(issue.ProjectId, userId, cancellationToken);
        EnsureRole(membership, minimum);
        return (issue, membership);
    }

    public Task<Issue?> LoadIssueAsync(
        int issueId,
        CancellationToken cancellationToken,
        IssueLoad load = IssueLoad.Full,
        bool track = false) =>
        LoadIssueCoreAsync(item => item.Id == issueId, cancellationToken, load, track);

    /// <summary>按 "PROJECT-123" 形式的问题 key 加载，数字是项目内序号而非全局 Id。</summary>
    public Task<Issue?> LoadIssueByKeyAsync(
        string issueKey,
        CancellationToken cancellationToken,
        IssueLoad load = IssueLoad.Full,
        bool track = false)
    {
        var normalized = (issueKey ?? string.Empty).Trim();
        var separator = normalized.LastIndexOf('-');
        if (separator <= 0 || separator == normalized.Length - 1) return Task.FromResult<Issue?>(null);

        var projectKey = normalized[..separator].ToUpperInvariant();
        if (!int.TryParse(normalized[(separator + 1)..], out var number) || number <= 0)
            return Task.FromResult<Issue?>(null);

        return LoadIssueCoreAsync(
            item => item.Project!.Key == projectKey && item.Number == number,
            cancellationToken, load, track);
    }

    private async Task<Issue?> LoadIssueCoreAsync(
        Expression<Func<Issue, bool>> predicate,
        CancellationToken cancellationToken,
        IssueLoad load,
        bool track)
    {
        var baseQuery = track ? db.Issues : db.Issues.AsNoTracking();

        var query = baseQuery
            .Include(item => item.Project)
            .Include(item => item.Column)
            .Include(item => item.Sprint)
            .Include(item => item.Assignee)
            .Include(item => item.Reporter);

        // AP-315：仅用于鉴权的路径不需要评论及作者，跳过该 Include 可减少一次 JOIN 与大量行物化。
        if (load != IssueLoad.Auth)
            query = query.Include(item => item.Comments)
                .ThenInclude(comment => comment.Author)
                .Include(item => item.Comments)
                .ThenInclude(comment => comment.AgentReads)
                .Include(item => item.Reporter);

        var issue = await query.FirstOrDefaultAsync(predicate, cancellationToken);

        // 附件元数据只补挂在只读快照上：写路径一律传 Light，
        // 既不需要附件，也不能把补挂出来的对象带进变更跟踪（否则会被当成新增记录写入）。
        if (issue is not null && load == IssueLoad.Full && !track)
            await AttachAttachmentMetadataAsync(issue, cancellationToken);

        return issue;
    }

    /// <summary>
    /// 附件元数据：只投影详情页要展示的字段，不取 <c>Content</c> 列，因此不会把图片二进制读进内存。
    /// 仅限无跟踪快照调用。
    /// </summary>
    private async Task AttachAttachmentMetadataAsync(Issue issue, CancellationToken cancellationToken)
    {
        var rows = await db.Attachments
            .AsNoTracking()
            .Where(attachment => attachment.IssueId == issue.Id)
            .OrderBy(attachment => attachment.CreatedAtUtc)
            .ThenBy(attachment => attachment.Id)
            .Select(attachment => new
            {
                attachment.Id,
                attachment.FileName,
                attachment.ContentType,
                attachment.SizeBytes,
                attachment.CreatedAtUtc,
                UploaderId = attachment.Uploader!.Id,
                UploaderEmail = attachment.Uploader.Email,
                UploaderName = attachment.Uploader.DisplayName,
                UploaderColor = attachment.Uploader.AvatarColor,
            })
            .ToListAsync(cancellationToken);

        foreach (var row in rows)
        {
            issue.Attachments.Add(new Attachment
            {
                Id = row.Id,
                IssueId = issue.Id,
                FileName = row.FileName,
                ContentType = row.ContentType,
                SizeBytes = row.SizeBytes,
                CreatedAtUtc = row.CreatedAtUtc,
                UploaderId = row.UploaderId,
                Uploader = new User
                {
                    Id = row.UploaderId,
                    Email = row.UploaderEmail,
                    DisplayName = row.UploaderName,
                    AvatarColor = row.UploaderColor,
                    // 只用于映射成用户展示信息（用户 DTO 不含密码字段），这里不查也不该查密码。
                    PasswordHash = string.Empty,
                },
            });
        }
    }

    /// <summary>
    /// 删除工单前先按主键批量清掉挂在它下面的评论 / 附件 / 变更历史。
    /// 走批量删除而不是「把附件实体连 BLOB 一起载入内存再 Remove」，
    /// 删一个带几十张截图的工单时才不会把几十 MB 读进托管内存。
    /// </summary>
    public async Task DeleteIssueCascadeAsync(int issueId, CancellationToken cancellationToken)
    {
        await db.Comments.Where(item => item.IssueId == issueId).ExecuteDeleteAsync(cancellationToken);
        await db.Attachments.Where(item => item.IssueId == issueId).ExecuteDeleteAsync(cancellationToken);
        await db.IssueHistories.Where(item => item.IssueId == issueId).ExecuteDeleteAsync(cancellationToken);
        // AP-227：关联关系是双向存储的，无论当前问题作为哪一端都要一起清理。
        await db.IssueLinks.Where(item => item.IssueId == issueId || item.RelatedIssueId == issueId)
            .ExecuteDeleteAsync(cancellationToken);
        await db.Issues.Where(item => item.Id == issueId).ExecuteDeleteAsync(cancellationToken);
    }

    /// <summary>
    /// AP-240：只投影 issue 主键与所属项目 key 的轻量定位，供 add_comment / move_issue / list_comments 等
    /// 只需要 id 与项目上下文的操作做权限校验，避免加载完整 issue、评论与附件元数据。
    /// </summary>
    public async Task<(int IssueId, string ProjectKey)> RequireIssueTargetAsync(
        int? issueId,
        string? issueKey,
        int userId,
        ProjectRole minimum = ProjectRole.Member,
        CancellationToken cancellationToken = default)
    {
        if (issueId is int id)
        {
            var target = await db.Issues.AsNoTracking()
                .Where(item => item.Id == id)
                .Select(item => new { item.Id, item.ProjectId, ProjectKey = item.Project!.Key })
                .FirstOrDefaultAsync(cancellationToken)
                ?? throw new DomainException("问题不存在。", StatusCodes.Status404NotFound);
            var targetMembership = await RequireMembershipAsync(target.ProjectId, userId, cancellationToken);
            EnsureRole(targetMembership, minimum);
            return (target.Id, target.ProjectKey);
        }

        var normalized = (issueKey ?? string.Empty).Trim();
        var separator = normalized.LastIndexOf('-');
        if (separator <= 0 || separator == normalized.Length - 1
            || !int.TryParse(normalized[(separator + 1)..], out var number) || number <= 0)
            throw new DomainException("问题不存在。", StatusCodes.Status404NotFound);

        var projectKey = normalized[..separator].ToUpperInvariant();
        var byKey = await db.Issues.AsNoTracking()
            .Where(item => item.Project!.Key == projectKey && item.Number == number)
            .Select(item => new { item.Id, item.ProjectId })
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new DomainException("问题不存在。", StatusCodes.Status404NotFound);
        var membership = await RequireMembershipAsync(byKey.ProjectId, userId, cancellationToken);
        EnsureRole(membership, minimum);
        return (byKey.Id, projectKey);
    }

    private static void EnsureRole(ProjectMember membership, ProjectRole minimum)
    {
        if (membership.Role < minimum)
        {
            throw new DomainException(
                minimum == ProjectRole.Admin ? "需要项目管理员权限。" : "只读成员无法执行该操作。",
                StatusCodes.Status403Forbidden);
        }
    }

    private async Task<ProjectMember> RequireMembershipAsync(int projectId, int userId, CancellationToken cancellationToken) =>
        await db.ProjectMembers
            .FirstOrDefaultAsync(item => item.ProjectId == projectId && item.UserId == userId, cancellationToken)
        ?? throw new DomainException("你不是该项目成员。", StatusCodes.Status403Forbidden);

    public async Task EnsureMemberAsync(int projectId, int userId, CancellationToken cancellationToken)
    {
        if (!await db.ProjectMembers.AnyAsync(item => item.ProjectId == projectId && item.UserId == userId, cancellationToken))
            throw new DomainException("指派对象必须是项目成员。", StatusCodes.Status400BadRequest);
    }
}
