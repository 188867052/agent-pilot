using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class SqlPerformanceController(SqlPerformanceService performance, IAppCache cache) : ControllerBase
{
    private static readonly TimeSpan OverviewTtl = TimeSpan.FromSeconds(10);
    private static readonly SingleFlight<string, SqlPerformanceResponse> Inflight = new();

    [HttpGet("api/sql-performance")]
    public async Task<ActionResult<SqlPerformanceResponse>> Get(
        [FromQuery] string? range,
        [FromQuery] string? search,
        [FromQuery] string? sortBy,
        [FromQuery] string? sortDir,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        CancellationToken cancellationToken = default)
    {
        var key = $"sqlperf:{range}:{search}:{sortBy}:{sortDir}:{page}:{pageSize}";
        var result = await Inflight.RunAsync(
            key,
            token => cache.GetOrCreateAsync(
                CacheScopes.Logs,
                key,
                OverviewTtl,
                innerToken => performance.GetAsync(range, search, sortBy, sortDir, page, pageSize, innerToken),
                token),
            cancellationToken);
        return Ok(result);
    }
}
