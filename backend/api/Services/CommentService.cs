using AutoMapper;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>评论与附件：都挂在问题上，权限跟随项目成员身份。</summary>
public sealed class CommentService(AppDbContext db, ProjectAccessService access, IMapper mapper)
{
    public const long MaxAttachmentBytes = 10 * 1024 * 1024;

    public async Task<IReadOnlyList<CommentDto>> ListAsync(int issueId, int userId, CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Viewer, cancellationToken);
        return issue.Comments
            .OrderBy(comment => comment.CreatedAtUtc)
            .Select(comment => mapper.Map<CommentDto>(comment))
            .ToList();
    }

    public async Task<CommentDto> AddAsync(
        int issueId,
        int userId,
        AddCommentRequest request,
        CancellationToken cancellationToken)
    {
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken);
        var body = (request.Body ?? string.Empty).Trim();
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

        return new CommentDto(comment.Id, comment.Body, mapper.Map<UserDto>(author), comment.CreatedAtUtc, null);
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
            .FirstOrDefaultAsync(item => item.Id == commentId, cancellationToken)
            ?? throw new DomainException("评论不存在。", StatusCodes.Status404NotFound);

        if (comment.AuthorId != userId)
            throw new DomainException("只能编辑自己的评论。", StatusCodes.Status403Forbidden);

        await access.EnsureMemberAsync(comment.Issue!.ProjectId, userId, cancellationToken);

        var body = (request.Body ?? string.Empty).Trim();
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
            comment.Id, comment.Body, mapper.Map<UserDto>(author), comment.CreatedAtUtc, comment.UpdatedAtUtc);
    }

    /// <summary>删除评论：严格限定作者本人，管理员也不能删除他人的评论。</summary>
    public async Task DeleteAsync(int commentId, int userId, CancellationToken cancellationToken)
    {
        var comment = await db.Comments
            .Include(item => item.Issue)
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
        var (issue, _) = await access.RequireIssueAsync(issueId, userId, ProjectRole.Member, cancellationToken);

        if (file is null || file.Length == 0)
            throw new DomainException("请选择要上传的文件。");
        if (file.Length > MaxAttachmentBytes)
            throw new DomainException("附件不能超过 10 MB。");

        await using var buffer = new MemoryStream();
        await file.CopyToAsync(buffer, cancellationToken);

        var attachment = new Attachment
        {
            IssueId = issue.Id,
            UploaderId = userId,
            FileName = SanitizeFileName(file.FileName),
            ContentType = string.IsNullOrWhiteSpace(file.ContentType) ? "application/octet-stream" : file.ContentType,
            SizeBytes = file.Length,
            Content = buffer.ToArray(),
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

    public async Task<(byte[] Content, string ContentType, string FileName)> DownloadAsync(
        int attachmentId,
        int userId,
        CancellationToken cancellationToken)
    {
        var attachment = await db.Attachments
            .AsNoTracking()
            .Include(item => item.Issue)
            .FirstOrDefaultAsync(item => item.Id == attachmentId, cancellationToken)
            ?? throw new DomainException("附件不存在。", StatusCodes.Status404NotFound);

        await access.EnsureMemberAsync(attachment.Issue!.ProjectId, userId, cancellationToken);

        return (attachment.Content, attachment.ContentType, attachment.FileName);
    }

    public async Task DeleteAttachmentAsync(int attachmentId, int userId, CancellationToken cancellationToken)
    {
        var attachment = await db.Attachments
            .Include(item => item.Issue)
            .FirstOrDefaultAsync(item => item.Id == attachmentId, cancellationToken)
            ?? throw new DomainException("附件不存在。", StatusCodes.Status404NotFound);

        await EnsureAllowedAsync(attachment.Issue!.ProjectId, attachment.UploaderId, userId, cancellationToken);

        db.Attachments.Remove(attachment);
        await db.SaveChangesAsync(cancellationToken);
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
