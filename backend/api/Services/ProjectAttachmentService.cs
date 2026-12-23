using AutoMapper;
using JiraLite.Api.Contracts;
using JiraLite.Api.Data;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Services;

/// <summary>项目级附件：新建项目或项目设置中上传，权限规则与问题附件一致。</summary>
public sealed partial class ProjectAttachmentService(AppDbContext db, ProjectAccessService access, IMapper mapper)
{
    public const long MaxAttachmentBytes = 10 * 1024 * 1024;

    public async Task<AttachmentDto> UploadAsync(
        string projectKey,
        int userId,
        IFormFile? file,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Member, cancellationToken);

        if (file is null || file.Length == 0)
            throw new DomainException("请选择要上传的文件。");
        if (file.Length > MaxAttachmentBytes)
            throw new DomainException("附件不能超过 10 MB。");

        await using var buffer = new MemoryStream();
        await file.CopyToAsync(buffer, cancellationToken);

        var attachment = new ProjectAttachment
        {
            ProjectId = project.Id,
            UploaderId = userId,
            FileName = SanitizeFileName(file.FileName),
            ContentType = string.IsNullOrWhiteSpace(file.ContentType) ? "application/octet-stream" : file.ContentType,
            SizeBytes = file.Length,
            Content = buffer.ToArray(),
            CreatedAtUtc = DateTime.UtcNow
        };

        db.ProjectAttachments.Add(attachment);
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

    public async Task<IReadOnlyList<AttachmentDto>> ListAsync(
        string projectKey,
        int userId,
        CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        var rows = await db.ProjectAttachments
            .AsNoTracking()
            .Where(item => item.ProjectId == project.Id)
            .Include(item => item.Uploader)
            .OrderByDescending(item => item.Id)
            .ToListAsync(cancellationToken);

        return rows
            .Select(item => new AttachmentDto(
                item.Id,
                item.FileName,
                item.ContentType,
                item.SizeBytes,
                mapper.Map<UserDto>(item.Uploader!),
                item.CreatedAtUtc))
            .ToList();
    }

    public async Task<(byte[] Content, string ContentType, string FileName)> DownloadAsync(
        int attachmentId,
        int userId,
        CancellationToken cancellationToken)
    {
        var attachment = await db.ProjectAttachments
            .AsNoTracking()
            .FirstOrDefaultAsync(item => item.Id == attachmentId, cancellationToken)
            ?? throw new DomainException("项目附件不存在。", StatusCodes.Status404NotFound);

        await access.EnsureMemberAsync(attachment.ProjectId, userId, cancellationToken);

        return (attachment.Content, attachment.ContentType, attachment.FileName);
    }

    public async Task DeleteAsync(int attachmentId, int userId, CancellationToken cancellationToken)
    {
        var attachment = await db.ProjectAttachments
            .FirstOrDefaultAsync(item => item.Id == attachmentId, cancellationToken)
            ?? throw new DomainException("项目附件不存在。", StatusCodes.Status404NotFound);

        await EnsureAllowedAsync(attachment.ProjectId, attachment.UploaderId, userId, cancellationToken);

        db.ProjectAttachments.Remove(attachment);
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task EnsureAllowedAsync(int projectId, int ownerId, int userId, CancellationToken cancellationToken)
    {
        var membership = await db.ProjectMembers
            .FirstOrDefaultAsync(item => item.ProjectId == projectId && item.UserId == userId, cancellationToken)
            ?? throw new DomainException("你不是该项目成员。", StatusCodes.Status403Forbidden);

        if (ownerId != userId && membership.Role != ProjectRole.Admin)
            throw new DomainException("只能删除自己上传的附件。", StatusCodes.Status403Forbidden);
    }

    private static string SanitizeFileName(string? fileName)
    {
        var name = Path.GetFileName(fileName ?? string.Empty).Trim();
        if (name.Length == 0) return "attachment";
        return name.Length > 200 ? name[^200..] : name;
    }
}
