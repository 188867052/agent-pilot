using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class SprintsController(SprintService sprints, ProjectAccessService access) : ControllerBase
{
    [HttpGet("api/projects/{projectKey}/sprints")]
    public async Task<ActionResult<IReadOnlyList<SprintDto>>> List(
        string projectKey,
        CancellationToken cancellationToken)
    {
        var project = await access.FindProjectAsync(projectKey, cancellationToken);
        await access.RequireProjectAsync(project.Key, User.RequireUserId(), ProjectRole.Viewer, cancellationToken);
        return Ok(await sprints.GetSprintsAsync(project, cancellationToken));
    }

    [HttpGet("api/projects/{projectKey}/backlog")]
    public async Task<ActionResult<BacklogDto>> Backlog(string projectKey, CancellationToken cancellationToken)
        => Ok(await sprints.GetBacklogAsync(projectKey, User.RequireUserId(), cancellationToken));

    [HttpPost("api/projects/{projectKey}/sprints")]
    public async Task<ActionResult<SprintDto>> Create(
        string projectKey,
        CreateSprintRequest request,
        CancellationToken cancellationToken)
        => Ok(await sprints.CreateAsync(projectKey, User.RequireUserId(), request, cancellationToken));

    [HttpPut("api/sprints/{sprintId:int}")]
    public async Task<ActionResult<SprintDto>> Update(
        int sprintId,
        UpdateSprintRequest request,
        CancellationToken cancellationToken)
        => Ok(await sprints.UpdateAsync(sprintId, User.RequireUserId(), request, cancellationToken));

    [HttpPost("api/sprints/{sprintId:int}/start")]
    public async Task<ActionResult<SprintDto>> Start(int sprintId, CancellationToken cancellationToken)
        => Ok(await sprints.StartAsync(sprintId, User.RequireUserId(), cancellationToken));

    [HttpPost("api/sprints/{sprintId:int}/complete")]
    public async Task<ActionResult<SprintDto>> Complete(int sprintId, CancellationToken cancellationToken)
        => Ok(await sprints.CompleteAsync(sprintId, User.RequireUserId(), cancellationToken));

    [HttpDelete("api/sprints/{sprintId:int}")]
    public async Task<IActionResult> Delete(int sprintId, CancellationToken cancellationToken)
    {
        await sprints.DeleteAsync(sprintId, User.RequireUserId(), cancellationToken);
        return NoContent();
    }
}
