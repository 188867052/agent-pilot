using System.Text.Json;
using AutoMapper;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>评论与附件：都挂在问题上，权限跟随项目成员身份。</summary>
public sealed class CommentService(
    AppDbContext db,
    ProjectAccessService access,
    IMapper mapper,
    IAppCache? cache = null,
    AttachmentPolicy? attachmentPolicy = null,
    ILogger<CommentService>? logger = null)
{
    private readonly ILogger<CommentService>? _logger = logger;

    public const long MaxAttachmentBytes = AttachmentPolicy.DefaultMaxBytesPerFile;

    public async Task<IReadOnlyList<CommentDto>> ListAsync(int issueId, int userId, CancellationToken cancellationToken)
    {
        // 评论列表不需要附件，用 Light 加载，避免每次刷新评论都白读一遍附件 BLOB。
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Viewer, cancellationToken, IssueLoad.Light);
        return issue.Comments
            .OrderByDescending(comment => comment.IsPinned)
            .ThenBy(comment => comment.CreatedAtUtc)
            .ThenBy(comment => comment.Id)
            .Select(comment => mapper.Map<CommentDto>(comment))
            .ToList();
    }

    /// <summary>
    /// AP-348：MCP 读取评论时由服务端批量登记已读。只登记读取前已存在、且不是当前账号自己写的评论；
    /// MERGE + HOLDLOCK 保证并发轮询不会重复插入，也不刷新首次已读时间。
    /// </summary>
    public async Task MarkAgentReadAsync(
        int issueId,
        int userId,
        string agentName,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(agentName)) return;
        var normalizedName = agentName.Trim();
        if (normalizedName.Length > 120) normalizedName = normalizedName[..120];
        var readAt = DateTime.UtcNow;
        var commentIds = await db.Comments.AsNoTracking()
            .Where(comment => comment.IssueId == issueId && comment.AuthorId != userId && comment.CreatedAtUtc <= readAt)
            .OrderBy(comment => comment.Id)
            .Select(comment => comment.Id)
            .ToListAsync(cancellationToken);
        if (commentIds.Count == 0) return;
        var existing = await db.AgentCommentReads.AsNoTracking()
            .Where(read => read.AgentName == normalizedName && commentIds.Contains(read.CommentId))
            .Select(read => read.CommentId).ToListAsync(cancellationToken);
        var missing = commentIds.Except(existing).ToList();
        if (missing.Count == 0) return;

        if (db.Database.IsSqlServer())
        {
            var payload = JsonSerializer.Serialize(missing.Select(id => new { Id = id, ReadAtUtc = readAt }));
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                MERGE [automation].[AgentCommentReads] WITH (HOLDLOCK) AS target
                USING (
                    SELECT CAST(item.[Id] AS INT) AS [CommentId],
                           CAST(item.[ReadAtUtc] AS DATETIME2(7)) AS [ReadAtUtc]
                    FROM OPENJSON({payload}) WITH ([Id] INT, [ReadAtUtc] DATETIME2(7)) AS item
                ) AS source
                ON target.[CommentId] = source.[CommentId] AND target.[AgentName] = {normalizedName}
                WHEN NOT MATCHED THEN
                    INSERT ([CommentId], [AgentName], [ReadAtUtc])
                    VALUES (source.[CommentId], {normalizedName}, source.[ReadAtUtc]);
                """, cancellationToken);
        }
        else
        {
            // SQLite 等测试提供程序不支持 OPENJSON/MERGE，用等价的事务批量插入保留可测试性。
            db.AgentCommentReads.AddRange(missing.Select(id => new AgentCommentRead
            {
                CommentId = id,
                AgentName = normalizedName,
                ReadAtUtc = readAt
            }));
            await db.SaveChangesAsync(cancellationToken);
        }

        var projectKey = await db.Issues.AsNoTracking()
            .Where(issue => issue.Id == issueId)
            .Select(issue => issue.Project!.Key)
            .FirstAsync(cancellationToken);
        if (cache is not null) await cache.BumpScopesAsync([CacheScopes.Project(projectKey), CacheScopes.Projects]);
    }

    public async Task<CommentDto> AddAsync(
        int issueId,
        int userId,
        AddCommentRequest request,
        CancellationToken cancellationToken)
    {
        // 附件内容与评论正文无关，Light 加载；随后要刷新工单更新时间，所以必须跟踪。
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Light, track: true);
        // AP-305：写入侧服务端白名单清洗 + 长度上限（REST 与 MCP 共用；MCP 不走模型校验）。
        var body = RichTextSanitizer.SanitizeComment(request.Body).Trim();
        if (body.Length == 0)
            throw new DomainException("请输入评论内容。");

        var comment = new Comment
        {
            IssueId = issue.Id,
            AuthorId = userId,
            Body = body,
            CreatedAtUtc = DateTime.UtcNow
        };

        db.Comments.Add(comment);
        issue.UpdatedAtUtc = comment.CreatedAtUtc;
        await db.SaveChangesAsync(cancellationToken);

        var author = await db.Users.AsNoTracking()
            .FirstAsync(user => user.Id == userId, cancellationToken);

        return new CommentDto(comment.Id, comment.Body, mapper.Map<UserDto>(author), comment.CreatedAtUtc, null,
            AgentReads: []);
    }

    /// <summary>编辑评论：严格限定作者本人，管理员也不能改他人的评论。</summary>
    public async Task<CommentDto> UpdateAsync(
        int commentId,
        int userId,
        UpdateCommentRequest request,
        CancellationToken cancellationToken)
    {
        var comment = await db.Comments
            .Include(item => item.Issue)
            .Include(item => item.AgentReads)
            .FirstOrDefaultAsync(item => item.Id == commentId, cancellationToken)
            ?? throw new DomainException("评论不存在。", StatusCodes.Status404NotFound);

        if (comment.AuthorId != userId)
            throw new DomainException("只能编辑自己的评论。", StatusCodes.Status403Forbidden);

        await access.EnsureMemberAsync(comment.Issue!.ProjectId, userId, cancellationToken);

        var body = RichTextSanitizer.SanitizeComment(request.Body).Trim();
        if (body.Length == 0)
            throw new DomainException("请输入评论内容。");

        var now = DateTime.UtcNow;
        comment.Body = body;
        comment.UpdatedAtUtc = now;
        comment.Issue!.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);

        var author = await db.Users.AsNoTracking()
            .FirstAsync(user => user.Id == userId, cancellationToken);

        return new CommentDto(
            comment.Id, comment.Body, mapper.Map<UserDto>(author), comment.CreatedAtUtc, comment.UpdatedAtUtc,
            comment.AgentReads.Select(read => new AgentCommentReadDto(read.AgentName, read.ReadAtUtc)).ToList(),
            comment.IsPinned, comment.PinnedAtUtc);
    }

    /// <summary>AP-322：置顶/取消置顶评论，仅项目管理员可操作；不改动正文与编辑归属。</summary>
    public async Task<CommentDto> SetPinnedAsync(
        int commentId,
        int userId,
        bool isPinned,
        CancellationToken cancellationToken)
    {
        var comment = await db.Comments
            .Include(item => item.Issue)
            .Include(item => item.Author)
            .Include(item => item.AgentReads)
            .FirstOrDefaultAsync(item => item.Id == commentId, cancellationToken)
            ?? throw new DomainException("评论不存在。", StatusCodes.Status404NotFound);

        // AP-362：RequireIssueAsync(ProjectRole.Admin) 已由 EnsureRole 统一校验并抛出 403，不再重复判断角色（原判断为死代码）。
        await access.RequireIssueAsync(
            comment.IssueId, userId, ProjectRole.Admin, cancellationToken, IssueLoad.Light);

        comment.IsPinned = isPinned;
        comment.PinnedAtUtc = isPinned ? DateTime.UtcNow : null;
        await db.SaveChangesAsync(cancellationToken);
        // AP-362：置顶 / 取消置顶属于管理员操作，记录审计日志（操作人、评论、所属工单与目标状态）。
        _logger?.LogInformation(
            "Business event: CommentPinned comment={CommentId} issue={IssueId} pinned={IsPinned} actor={UserId}",
            comment.Id, comment.IssueId, isPinned, userId);

        return new CommentDto(
            comment.Id, comment.Body, mapper.Map<UserDto>(comment.Author),
            comment.CreatedAtUtc, comment.UpdatedAtUtc,
            comment.AgentReads.Select(read => new AgentCommentReadDto(read.AgentName, read.ReadAtUtc)).ToList(),
            comment.IsPinned, comment.PinnedAtUtc);
    }

    /// <summary>删除评论：严格限定作者本人，管理员也不能删除他人的评论。</summary>
    public async Task DeleteAsync(int commentId, int userId, CancellationToken cancellationToken)
    {
        var comment = await db.Comments
            .Include(item => item.Issue)
            .Include(item => item.AgentReads)
            .FirstOrDefaultAsync(item => item.Id == commentId, cancellationToken)
            ?? throw new DomainException("评论不存在。", StatusCodes.Status404NotFound);

        if (comment.AuthorId != userId)
            throw new DomainException("只能删除自己的评论。", StatusCodes.Status403Forbidden);

        await access.EnsureMemberAsync(comment.Issue!.ProjectId, userId, cancellationToken);

        db.Comments.Remove(comment);
        await db.SaveChangesAsync(cancellationToken);
    }

    public async Task<AttachmentDto> UploadAsync(
        int issueId,
        int userId,
        IFormFile? file,
        CancellationToken cancellationToken)
    {
        // 上传新附件时完全用不到已存在的附件内容，Light 加载；随后要刷新工单更新时间，所以必须跟踪。
        var (issue, _) = await access.RequireIssueAsync(
            issueId, userId, ProjectRole.Member, cancellationToken, IssueLoad.Light, track: true);

        if (file is null || file.Length == 0)
            throw new DomainException("请选择要上传的文件。");
        var policy = attachmentPolicy ?? new AttachmentPolicy();
        // AP-305：单文件大小上限（413），随后按扩展名 / MIME 白名单与图片 magic number 校验（400）。
        policy.ValidateSize(file.Length);

        await using var buffer = new MemoryStream();
        await file.CopyToAsync(buffer, cancellationToken);
        var content = buffer.ToArray();
        var normalizedContentType = policy.Validate(file.FileName, file.ContentType, content);

        var attachment = new Attachment
        {
            IssueId = issue.Id,
            UploaderId = userId,
            FileName = SanitizeFileName(file.FileName),
            ContentType = normalizedContentType,
            SizeBytes = content.Length,
            Content = content,
            CreatedAtUtc = DateTime.UtcNow
        };

        db.Attachments.Add(attachment);
        issue.UpdatedAtUtc = attachment.CreatedAtUtc;
        await db.SaveChangesAsync(cancellationToken);

        var uploader = await db.Users.AsNoTracking()
            .FirstAsync(user => user.Id == userId, cancellationToken);

        return new AttachmentDto(
            attachment.Id,
            attachment.FileName,
            attachment.ContentType,
            attachment.SizeBytes,
            mapper.Map<UserDto>(uploader),
            attachment.CreatedAtUtc);
    }

    /// <summary>
    /// 附件下载结果。<see cref="NotModified" /> 为真时客户端缓存仍然有效，无需回传内容。
    /// </summary>
    public sealed record AttachmentDownload(
        bool NotModified,
        byte[] Content,
        string ContentType,
        string FileName,
        string ETag,
        DateTimeOffset LastModifiedUtc);

    public async Task<(byte[] Content, string ContentType, string FileName)> DownloadAsync(
        int attachmentId,
        int userId,
        CancellationToken cancellationToken)
    {
        var download = await ResolveDownloadAsync(attachmentId, userId, null, cancellationToken);
        return (download.Content, download.ContentType, download.FileName);
    }

    /// <summary>
    /// 解析附件下载请求。附件内容写入后不再变化（只能整体删除），因此可以用
    /// 「附件 Id + 大小 + 创建时间」作为强 ETag，配合 If-None-Match 直接回 304，
    /// 让重复打开同一工单的详情页不必再把几百 KB 的图片从数据库里整块读出来。
    /// </summary>
    public async Task<AttachmentDownload> ResolveDownloadAsync(
        int attachmentId,
        int userId,
        string? ifNoneMatch,
        CancellationToken cancellationToken)
    {
        // 定向投影：只取下载需要的列 + 权限校验用的项目 Id，不构造完整实体。
        var row = await db.Attachments
            .AsNoTracking()
            .Where(item => item.Id == attachmentId)
            .Select(item => new
            {
                item.Content,
                item.ContentType,
                item.FileName,
                item.SizeBytes,
                item.CreatedAtUtc,
                ProjectId = item.Issue!.ProjectId,
            })
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new DomainException("附件不存在。", StatusCodes.Status404NotFound);

        await access.EnsureMemberAsync(row.ProjectId, userId, cancellationToken);

        var lastModified = new DateTimeOffset(DateTime.SpecifyKind(row.CreatedAtUtc, DateTimeKind.Utc));
        var etag = $"\"att-{attachmentId}-{row.SizeBytes}-{row.CreatedAtUtc.Ticks}\"";
        var notModified = IsNotModified(ifNoneMatch, etag);

        return new AttachmentDownload(
            notModified,
            notModified ? Array.Empty<byte>() : row.Content,
            row.ContentType,
            row.FileName,
            etag,
            lastModified);
    }

    /// <summary>
    /// HTTP 条件请求判定：If-None-Match 含 * 或与当前强 ETag 相等（忽略弱校验标记 W/）即视为未变化。
    /// </summary>
    internal static bool IsNotModified(string? ifNoneMatch, string etag)
    {
        if (string.IsNullOrWhiteSpace(ifNoneMatch)) return false;

        return ifNoneMatch
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries)
            .Any(candidate => candidate == "*" ||
                              (candidate.StartsWith("W/", StringComparison.Ordinal) ? candidate[2..] : candidate) == etag);
    }

    public async Task DeleteAttachmentAsync(int attachmentId, int userId, CancellationToken cancellationToken)
    {
        // 删除只需要归属信息，先轻量查一次；随后用批量删除，避免为了删一行而把附件 BLOB 读进内存。
        var row = await db.Attachments
            .AsNoTracking()
            .Where(item => item.Id == attachmentId)
            .Select(item => new { item.Id, item.UploaderId, ProjectId = item.Issue!.ProjectId, ProjectKey = item.Issue!.Project!.Key })
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new DomainException("附件不存在。", StatusCodes.Status404NotFound);

        await EnsureAllowedAsync(row.ProjectId, row.UploaderId, userId, cancellationToken);

        await db.Attachments.Where(item => item.Id == row.Id).ExecuteDeleteAsync(cancellationToken);
        // AP-224 返工：批量删除不经过 SaveChanges，需手动失效该项目读缓存（issue 详情里的附件列表）。
        if (cache is not null) await cache.BumpScopesAsync([CacheScopes.Project(row.ProjectKey)]);
    }

    private async Task EnsureAllowedAsync(int projectId, int ownerId, int userId, CancellationToken cancellationToken)
    {
        var membership = await db.ProjectMembers
            .FirstOrDefaultAsync(item => item.ProjectId == projectId && item.UserId == userId, cancellationToken)
            ?? throw new DomainException("你不是该项目成员。", StatusCodes.Status403Forbidden);

        if (ownerId != userId && membership.Role != ProjectRole.Admin)
            throw new DomainException("只能删除自己创建的内容。", StatusCodes.Status403Forbidden);
    }

    private static string SanitizeFileName(string? fileName)
    {
        var name = Path.GetFileName(fileName ?? string.Empty).Trim();
        if (name.Length == 0)
            return "attachment";
        return name.Length > 200 ? name[^200..] : name;
    }
}
