using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class IssuesController(IssueService issues, CommentService comments, IAppCache cache) : ControllerBase
{
    private static readonly TimeSpan IssuesListTtl = TimeSpan.FromSeconds(8);

    [HttpGet("api/projects/{projectKey}/issues")]
    public async Task<ActionResult<IReadOnlyList<IssueSummaryDto>>> List(
        string projectKey,
        [FromQuery] IssueQuery query,
        CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        var queryString = Request.QueryString.Value ?? string.Empty;
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"issues:{userId}:{queryString}",
            IssuesListTtl,
            token => issues.QueryAsync(projectKey, userId, query, token),
            cancellationToken);
        return Ok(result);
    }

    [HttpPost("api/projects/{projectKey}/issues")]
    public async Task<ActionResult<IssueDetailDto>> Create(
        string projectKey,
        CreateIssueRequest request,
        CancellationToken cancellationToken)
    {
        var created = await issues.CreateAsync(projectKey, User.RequireUserId(), request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { issueId = created.Id }, created);
    }

    [HttpGet("api/issues/{issueId:int}")]
    public async Task<ActionResult<IssueDetailDto>> Get(int issueId, CancellationToken cancellationToken)
        => Ok(await issues.GetAsync(issueId, User.RequireUserId(), cancellationToken));

    /// <summary>按问题 key（如 WORKSPACE-38）查询，供扁平化详情页 URL 使用。</summary>
    [HttpGet("api/issues/key/{issueKey}")]
    public async Task<ActionResult<IssueDetailDto>> GetByKey(string issueKey, CancellationToken cancellationToken)
        => Ok(await issues.GetByKeyAsync(issueKey, User.RequireUserId(), cancellationToken));

    [HttpPut("api/issues/{issueId:int}")]
    public async Task<ActionResult<IssueDetailDto>> Update(
        int issueId,
        UpdateIssueRequest request,
        CancellationToken cancellationToken)
        => Ok(await issues.UpdateAsync(issueId, User.RequireUserId(), request, cancellationToken));

    [HttpDelete("api/issues/{issueId:int}")]
    public async Task<IActionResult> Delete(int issueId, CancellationToken cancellationToken)
    {
        await issues.DeleteAsync(issueId, User.RequireUserId(), cancellationToken);
        return NoContent();
    }

    /// <summary>看板拖拽：改列并插入到 beforeIssueId 之前（为空则放到列尾）。</summary>
    [HttpPost("api/issues/{issueId:int}/move")]
    public async Task<ActionResult<IssueSummaryDto>> Move(
        int issueId,
        MoveIssueRequest request,
        CancellationToken cancellationToken)
        => Ok(await issues.MoveAsync(issueId, User.RequireUserId(), request, cancellationToken));

    [HttpPost("api/issues/{issueId:int}/sprint")]
    public async Task<ActionResult<IssueSummaryDto>> AssignSprint(
        int issueId,
        AssignSprintRequest request,
        CancellationToken cancellationToken)
        => Ok(await issues.AssignSprintAsync(issueId, User.RequireUserId(), request.SprintId, cancellationToken));

    // ---------------- 评论 ----------------
    [HttpGet("api/issues/{issueId:int}/comments")]
    public async Task<ActionResult<IReadOnlyList<CommentDto>>> ListComments(
        int issueId,
        CancellationToken cancellationToken)
        => Ok(await comments.ListAsync(issueId, User.RequireUserId(), cancellationToken));

    [HttpPost("api/issues/{issueId:int}/comments")]
    public async Task<ActionResult<CommentDto>> AddComment(
        int issueId,
        AddCommentRequest request,
        CancellationToken cancellationToken)
        => Ok(await comments.AddAsync(issueId, User.RequireUserId(), request, cancellationToken));

    // ---------------- 字段变更历史 ----------------
    [HttpGet("api/issues/{issueId:int}/history")]
    public async Task<ActionResult<PagedResult<IssueHistoryDto>>> ListHistory(
        int issueId,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
        => Ok(await issues.ListHistoryAsync(issueId, User.RequireUserId(), page, pageSize, cancellationToken));

    [HttpPut("api/comments/{commentId:int}")]
    public async Task<ActionResult<CommentDto>> UpdateComment(
        int commentId,
        UpdateCommentRequest request,
        CancellationToken cancellationToken)
        => Ok(await comments.UpdateAsync(commentId, User.RequireUserId(), request, cancellationToken));

    [HttpDelete("api/comments/{commentId:int}")]
    public async Task<IActionResult> DeleteComment(int commentId, CancellationToken cancellationToken)
    {
        await comments.DeleteAsync(commentId, User.RequireUserId(), cancellationToken);
        return NoContent();
    }

    // ---------------- 附件 ----------------
    [HttpPost("api/issues/{issueId:int}/attachments")]
    [RequestSizeLimit(CommentService.MaxAttachmentBytes + 1024 * 1024)]
    public async Task<ActionResult<AttachmentDto>> UploadAttachment(
        int issueId,
        [FromForm] IFormFile? file,
        CancellationToken cancellationToken)
        => Ok(await comments.UploadAsync(issueId, User.RequireUserId(), file, cancellationToken));

    [HttpGet("api/attachments/{attachmentId:int}/download")]
    public async Task<IActionResult> DownloadAttachment(int attachmentId, CancellationToken cancellationToken)
    {
        var download = await comments.ResolveDownloadAsync(
            attachmentId, User.RequireUserId(), Request.Headers.IfNoneMatch, cancellationToken);

        // 附件内容写入后不会再变（只能整体删除），所以可以放心让浏览器私有缓存；
        // 附件被删除后 Id 不会复用，重新上传也是新 Id，不存在缓存串内容的问题。
        Response.Headers.ETag = download.ETag;
        Response.Headers["Cache-Control"] = "private, max-age=86400, must-revalidate";
        Response.Headers.LastModified = download.LastModifiedUtc.ToString("R");

        if (download.NotModified) return StatusCode(StatusCodes.Status304NotModified);

        return File(download.Content, download.ContentType, download.FileName);
    }

    [HttpDelete("api/attachments/{attachmentId:int}")]
    public async Task<IActionResult> DeleteAttachment(int attachmentId, CancellationToken cancellationToken)
    {
        await comments.DeleteAttachmentAsync(attachmentId, User.RequireUserId(), cancellationToken);
        return NoContent();
    }
}
