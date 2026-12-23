using JiraLite.Api.Contracts;
using JiraLite.Api.Infrastructure;
using JiraLite.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace JiraLite.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/projects")]
public sealed class ProjectsController(
    ProjectService projects,
    WorkflowService workflow,
    ProjectAttachmentService attachments) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<ProjectSummaryDto>>> List(CancellationToken cancellationToken)
        => Ok(await projects.ListAsync(User.RequireUserId(), cancellationToken));

    [HttpPost]
    public async Task<ActionResult<ProjectDetailDto>> Create(
        CreateProjectRequest request,
        CancellationToken cancellationToken)
    {
        var created = await projects.CreateAsync(User.RequireUserId(), request, cancellationToken);
        return CreatedAtAction(nameof(Get), new { projectKey = created.Key }, created);
    }

    [HttpGet("{projectKey}")]
    public async Task<ActionResult<ProjectDetailDto>> Get(string projectKey, CancellationToken cancellationToken)
        => Ok(await projects.GetAsync(projectKey, User.RequireUserId(), cancellationToken));

    [HttpPut("{projectKey}")]
    public async Task<ActionResult<ProjectDetailDto>> Update(
        string projectKey,
        UpdateProjectRequest request,
        CancellationToken cancellationToken)
        => Ok(await projects.UpdateAsync(projectKey, User.RequireUserId(), request, cancellationToken));

    // ---------------- 项目附件 ----------------
    [HttpGet("{projectKey}/attachments")]
    public async Task<ActionResult<IReadOnlyList<AttachmentDto>>> ListAttachments(
        string projectKey,
        CancellationToken cancellationToken)
        => Ok(await attachments.ListAsync(projectKey, User.RequireUserId(), cancellationToken));

    [HttpPost("{projectKey}/attachments")]
    [RequestSizeLimit(ProjectAttachmentService.MaxAttachmentBytes + 1024 * 1024)]
    public async Task<ActionResult<AttachmentDto>> UploadAttachment(
        string projectKey,
        [FromForm] IFormFile? file,
        CancellationToken cancellationToken)
        => Ok(await attachments.UploadAsync(projectKey, User.RequireUserId(), file, cancellationToken));

    // ---------------- 成员 ----------------
    [HttpGet("{projectKey}/members")]
    public async Task<ActionResult<IReadOnlyList<MemberDto>>> ListMembers(
        string projectKey,
        CancellationToken cancellationToken)
        => Ok(await projects.ListMembersAsync(projectKey, User.RequireUserId(), cancellationToken));

    [HttpPost("{projectKey}/members")]
    public async Task<ActionResult<MemberDto>> AddMember(
        string projectKey,
        AddMemberRequest request,
        CancellationToken cancellationToken)
        => Ok(await projects.AddMemberAsync(projectKey, User.RequireUserId(), request, cancellationToken));

    [HttpPatch("{projectKey}/members/{memberUserId:int}")]
    public async Task<IActionResult> UpdateMemberRole(
        string projectKey,
        int memberUserId,
        UpdateMemberRequest request,
        CancellationToken cancellationToken)
    {
        await projects.UpdateMemberRoleAsync(projectKey, User.RequireUserId(), memberUserId, request, cancellationToken);
        return NoContent();
    }

    [HttpDelete("{projectKey}/members/{memberUserId:int}")]
    public async Task<IActionResult> RemoveMember(
        string projectKey,
        int memberUserId,
        CancellationToken cancellationToken)
    {
        await projects.RemoveMemberAsync(projectKey, User.RequireUserId(), memberUserId, cancellationToken);
        return NoContent();
    }

    // ---------------- 工作流列 ----------------
    [HttpGet("{projectKey}/columns")]
    public async Task<ActionResult<IReadOnlyList<ColumnDto>>> ListColumns(
        string projectKey,
        CancellationToken cancellationToken)
        => Ok(await workflow.ListAsync(projectKey, User.RequireUserId(), cancellationToken));

    [HttpPost("{projectKey}/columns")]
    public async Task<ActionResult<ColumnDto>> CreateColumn(
        string projectKey,
        CreateColumnRequest request,
        CancellationToken cancellationToken)
        => Ok(await workflow.CreateAsync(projectKey, User.RequireUserId(), request, cancellationToken));

    [HttpPatch("{projectKey}/columns/{columnId:int}")]
    public async Task<ActionResult<ColumnDto>> UpdateColumn(
        string projectKey,
        int columnId,
        UpdateColumnRequest request,
        CancellationToken cancellationToken)
        => Ok(await workflow.UpdateAsync(projectKey, User.RequireUserId(), columnId, request, cancellationToken));

    [HttpPost("{projectKey}/columns/reorder")]
    public async Task<ActionResult<IReadOnlyList<ColumnDto>>> ReorderColumns(
        string projectKey,
        ReorderColumnsRequest request,
        CancellationToken cancellationToken)
        => Ok(await workflow.ReorderAsync(projectKey, User.RequireUserId(), request, cancellationToken));

    [HttpDelete("{projectKey}/columns/{columnId:int}")]
    public async Task<IActionResult> DeleteColumn(
        string projectKey,
        int columnId,
        CancellationToken cancellationToken)
    {
        await workflow.DeleteAsync(projectKey, User.RequireUserId(), columnId, cancellationToken);
        return NoContent();
    }
}
