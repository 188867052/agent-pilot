using JiraLite.Api.Contracts;
using JiraLite.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace JiraLite.Api.Controllers;

[ApiController]
[Authorize]
public sealed class ApiLogsController(ApiLogService logs) : ControllerBase
{
    [HttpGet("api/logs")]
    public async Task<ActionResult<ApiLogPageResponse>> Get(
        [FromQuery] string? range,
        [FromQuery] string? method,
        [FromQuery] string? result,
        [FromQuery] string? search,
        [FromQuery] string? sortBy,
        [FromQuery] string? sortDir,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
        => Ok(await logs.GetAsync(range, method, result, search, sortBy, sortDir, page, pageSize, cancellationToken));
}
