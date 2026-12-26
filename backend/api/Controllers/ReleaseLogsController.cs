using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-219：Release 发布日志查询与登记。</summary>
[ApiController]
[Authorize]
[Route("api/release-logs")]
public sealed class ReleaseLogsController(ReleaseLogService logs) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<ReleaseLogPageDto>> Get(
        [FromQuery] string? search,
        [FromQuery] string? sortBy,
        [FromQuery] string? sortDir,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
        => Ok(await logs.QueryAsync(search, sortBy, sortDir, page, pageSize, cancellationToken));

    [HttpPost]
    public async Task<ActionResult<ReleaseLogDto>> Create(
        CreateReleaseLogRequest request,
        CancellationToken cancellationToken)
        => Ok(await logs.AddAsync(request, User.RequireUserId(), cancellationToken));
}
