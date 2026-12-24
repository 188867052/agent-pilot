using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
[Route("api/projects")]
public sealed class ProjectsController(
    ProjectService projects,
    WorkflowService workflow) : ControllerBase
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

    [HttpPost("reorder")]
    public async Task<ActionResult<IReadOnlyList<ProjectSummaryDto>>> Reorder(
        ReorderProjectsRequest request,
        CancellationToken cancellationToken)
        => Ok(await projects.ReorderAsync(User.RequireUserId(), request, cancellationToken));

    [HttpGet("{projectKey}")]
    public async Task<ActionResult<ProjectDetailDto>> Get(string projectKey, CancellationToken cancellationToken)
        => Ok(await projects.GetAsync(projectKey, User.RequireUserId(), cancellationToken));

    // AP-95: 读取项目描述中 GitHub 仓库的 README.md 原文。
    [HttpGet("{projectKey}/readme")]
    public async Task<ActionResult<ProjectReadmeDto>> Readme(string projectKey, CancellationToken cancellationToken)
    {
        var readme = await projects.GetReadmeAsync(projectKey, User.RequireUserId(), cancellationToken);
        return readme is null ? NotFound(new { message = "该项目未配置 GitHub README 文档。" }) : Ok(readme);
    }

    [HttpPut("{projectKey}")]
    public async Task<ActionResult<ProjectDetailDto>> Update(
        string projectKey,
        UpdateProjectRequest request,
        CancellationToken cancellationToken)
        => Ok(await projects.UpdateAsync(projectKey, User.RequireUserId(), request, cancellationToken));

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
