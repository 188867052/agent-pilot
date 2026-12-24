using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class BoardController(BoardService board, DashboardService dashboard) : ControllerBase
{
    [HttpGet("api/projects/{projectKey}/board")]
    public async Task<ActionResult<BoardDto>> Get(
        string projectKey,
        [FromQuery] int? sprintId,
        CancellationToken cancellationToken)
        => Ok(await board.GetAsync(projectKey, User.RequireUserId(), sprintId, cancellationToken));

    [HttpGet("api/projects/{projectKey}/dashboard")]
    public async Task<ActionResult<DashboardDto>> Dashboard(
        string projectKey,
        CancellationToken cancellationToken)
        => Ok(await dashboard.GetAsync(projectKey, User.RequireUserId(), cancellationToken));
}
