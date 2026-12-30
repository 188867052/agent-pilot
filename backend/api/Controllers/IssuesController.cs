using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class IssuesController(
    IssueService issues,
    CommentService comments,
    RelatedIssueService relatedIssues,
    ProjectAccessService access,
    IAppCache cache) : ControllerBase
{
    private static readonly TimeSpan IssuesListTtl = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan IssueReadTtl = TimeSpan.FromSeconds(8);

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
    {
        var userId = User.RequireUserId();
        var (_, projectKey) = await access.RequireIssueTargetAsync(issueId, null, userId, ProjectRole.Viewer, cancellationToken);
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"issue:{issueId}",
            IssueReadTtl,
            token => issues.GetAsync(issueId, userId, token),
            cancellationToken);
        return Ok(result);
    }

    /// <summary>按问题 key（如 WORKSPACE-38）查询，供扁平化详情页 URL 使用。</summary>
    [HttpGet("api/issues/key/{issueKey}")]
    public async Task<ActionResult<IssueDetailDto>> GetByKey(string issueKey, CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        var (issueId, projectKey) = await access.RequireIssueTargetAsync(null, issueKey, userId, ProjectRole.Viewer, cancellationToken);
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"issue:{issueId}",
            IssueReadTtl,
            token => issues.GetByKeyAsync(issueKey, userId, token),
            cancellationToken);
        return Ok(result);
    }

    [HttpPut("api/issues/{issueId:int}")]
    public async Task<ActionResult<IssueDetailDto>> Update(
        int issueId,
        UpdateIssueRequest request,
        CancellationToken cancellationToken)
        => Ok(await issues.UpdateAsync(issueId, User.RequireUserId(), request, cancellationToken));

    /// <summary>AP-326：设置 / 取消 hotfix 标记（仅项目管理员），hotfix 工单合并后单发部署。</summary>
    [HttpPut("api/issues/{issueId:int}/hotfix")]
    public async Task<ActionResult<IssueDetailDto>> SetHotfix(
        int issueId,
        SetHotfixRequest request,
        CancellationToken cancellationToken)
        => Ok(await issues.SetHotfixAsync(issueId, User.RequireUserId(), request.IsHotfix, cancellationToken));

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
    {
        var userId = User.RequireUserId();
        var (_, projectKey) = await access.RequireIssueTargetAsync(issueId, null, userId, ProjectRole.Viewer, cancellationToken);
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"comments:{issueId}",
            IssueReadTtl,
            token => comments.ListAsync(issueId, userId, token),
            cancellationToken);
        return Ok(result);
    }

    [HttpPost("api/issues/{issueId:int}/comments")]
    public async Task<ActionResult<CommentDto>> AddComment(
        int issueId,
        AddCommentRequest request,
        CancellationToken cancellationToken)
        => Ok(await comments.AddAsync(issueId, User.RequireUserId(), request, cancellationToken));

    // ---------------- 相关工单（AP-227） ----------------
    /// <summary>详情页附件下方、评论上方的相关工单列表，分页返回。</summary>
    [HttpGet("api/issues/{issueId:int}/related")]
    public async Task<ActionResult<PagedResult<RelatedIssueDto>>> ListRelated(
        int issueId,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = RelatedIssueService.DefaultPageSize,
        CancellationToken cancellationToken = default)
    {
        var userId = User.RequireUserId();
        var (_, projectKey) = await access.RequireIssueTargetAsync(issueId, null, userId, ProjectRole.Viewer, cancellationToken);
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"related:{issueId}:{page}:{pageSize}",
            IssueReadTtl,
            token => relatedIssues.ListAsync(issueId, userId, page, pageSize, token),
            cancellationToken);
        return Ok(result);
    }

    /// <summary>添加弹窗的候选搜索：按标题 / 工单 key 搜索当前用户可见的问题，排除自身与已关联项。</summary>
    [HttpGet("api/issues/{issueId:int}/related/candidates")]
    public async Task<ActionResult<PagedResult<RelatedIssueDto>>> SearchRelatedCandidates(
        int issueId,
        [FromQuery] string? search = null,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = RelatedIssueService.DefaultCandidatePageSize,
        CancellationToken cancellationToken = default)
        => Ok(await relatedIssues.SearchCandidatesAsync(
            issueId, User.RequireUserId(), search, page, pageSize, cancellationToken));

    /// <summary>添加相关工单（双向关联，重复添加幂等成功）。</summary>
    [HttpPost("api/issues/{issueId:int}/related")]
    public async Task<ActionResult<RelatedIssueDto>> AddRelated(
        int issueId,
        AddRelatedIssueRequest request,
        CancellationToken cancellationToken)
        => Ok(await relatedIssues.AddAsync(issueId, User.RequireUserId(), request.RelatedIssueId, cancellationToken, request.LinkType));

    /// <summary>删除相关工单关系（双向一起移除）。</summary>
    [HttpDelete("api/issues/{issueId:int}/related/{relatedIssueId:int}")]
    public async Task<IActionResult> RemoveRelated(
        int issueId,
        int relatedIssueId,
        CancellationToken cancellationToken)
    {
        await relatedIssues.RemoveAsync(issueId, relatedIssueId, User.RequireUserId(), cancellationToken);
        return NoContent();
    }

    // ---------------- 字段变更历史 ----------------
    [HttpGet("api/issues/{issueId:int}/history")]
    public async Task<ActionResult<PagedResult<IssueHistoryDto>>> ListHistory(
        int issueId,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
    {
        var userId = User.RequireUserId();
        var (_, projectKey) = await access.RequireIssueTargetAsync(issueId, null, userId, ProjectRole.Viewer, cancellationToken);
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"history:{issueId}:{page}:{pageSize}",
            IssueReadTtl,
            token => issues.ListHistoryAsync(issueId, userId, page, pageSize, token),
            cancellationToken);
        return Ok(result);
    }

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

    /// <summary>AP-322：置顶 / 取消置顶评论（仅项目管理员）。</summary>
    [HttpPut("api/comments/{commentId:int}/pin")]
    public async Task<ActionResult<CommentDto>> SetCommentPinned(
        int commentId,
        UpdateCommentPinRequest request,
        CancellationToken cancellationToken)
        => Ok(await comments.SetPinnedAsync(commentId, User.RequireUserId(), request.IsPinned, cancellationToken));

    // ---------------- 附件 ----------------
    [HttpPost("api/issues/{issueId:int}/attachments")]
    [RequestSizeLimit(AttachmentPolicy.DefaultMaxRequestBytes)]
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

        // AP-305：下载响应头加固——禁止浏览器 MIME 嗅探；非图片附件一律按附件下载，图片保持 inline 以便富文本 <img> 正常渲染。
        Response.Headers["X-Content-Type-Options"] = "nosniff";
        var isInlineImage = download.ContentType.StartsWith("image/", StringComparison.OrdinalIgnoreCase);
        Response.Headers.ContentDisposition =
            $"{(isInlineImage ? "inline" : "attachment")}; filename*=UTF-8''{Uri.EscapeDataString(download.FileName)}";

        return File(download.Content, download.ContentType, download.FileName);
    }

    [HttpDelete("api/attachments/{attachmentId:int}")]
    public async Task<IActionResult> DeleteAttachment(int attachmentId, CancellationToken cancellationToken)
    {
        await comments.DeleteAttachmentAsync(attachmentId, User.RequireUserId(), cancellationToken);
        return NoContent();
    }
}
