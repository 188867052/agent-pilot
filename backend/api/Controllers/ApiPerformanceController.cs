using AgentPilot.Api.Contracts;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class ApiPerformanceController(ApiPerformanceService performance) : ControllerBase
{
    [HttpGet("api/performance")]
    public async Task<ActionResult<ApiPerformanceResponse>> Get(
        [FromQuery] string? range,
        [FromQuery] string? search,
        [FromQuery] string? sortBy,
        [FromQuery] string? sortDir,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        CancellationToken cancellationToken = default)
        => Ok(await performance.GetAsync(range, search, sortBy, sortDir, page, pageSize, cancellationToken));
}
