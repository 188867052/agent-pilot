using JiraLite.Api.Infrastructure;
using JiraLite.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace JiraLite.Api.Controllers;

[ApiController]
[Authorize]
public sealed class ProjectAttachmentsController(ProjectAttachmentService attachments) : ControllerBase
{
    [HttpGet("api/project-attachments/{attachmentId:int}/download")]
    public async Task<IActionResult> Download(int attachmentId, CancellationToken cancellationToken)
    {
        var (content, contentType, fileName) = await attachments.DownloadAsync(
            attachmentId, User.RequireUserId(), cancellationToken);
        return File(content, contentType, fileName);
    }

    [HttpDelete("api/project-attachments/{attachmentId:int}")]
    public async Task<IActionResult> Delete(int attachmentId, CancellationToken cancellationToken)
    {
        await attachments.DeleteAsync(attachmentId, User.RequireUserId(), cancellationToken);
        return NoContent();
    }
}
