using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class BoardController(BoardService board, DashboardService dashboard, IAppCache cache) : ControllerBase
{
    private static readonly TimeSpan BoardTtl = TimeSpan.FromSeconds(8);
    private static readonly TimeSpan DashboardTtl = TimeSpan.FromSeconds(10);

    [HttpGet("api/projects/{projectKey}/board")]
    public async Task<ActionResult<BoardDto>> Get(
        string projectKey,
        [FromQuery] int? sprintId,
        CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"board:{userId}:{sprintId?.ToString() ?? "all"}",
            BoardTtl,
            token => board.GetAsync(projectKey, userId, sprintId, token),
            cancellationToken);
        return Ok(result);
    }

    [HttpGet("api/projects/{projectKey}/dashboard")]
    public async Task<ActionResult<DashboardDto>> Dashboard(
        string projectKey,
        CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Project(projectKey),
            $"dashboard:{userId}",
            DashboardTtl,
            token => dashboard.GetAsync(projectKey, userId, token),
            cancellationToken);
        return Ok(result);
    }
}
