using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class ApiPerformanceController(ApiPerformanceService performance, IAppCache cache) : ControllerBase
{
    // AP-318：性能面板为监控统计，短时缓存可避免多客户端并发刷新时重复执行 24h 全量聚合；
    // 缓存键包含全部查询参数（含排序与分页），10 秒后自然过期，不影响实时性判断。
    private static readonly TimeSpan OverviewTtl = TimeSpan.FromSeconds(10);

    // AP-330（第二轮）：同一缓存键的并发未命中只放行一个请求去查 SP，其余等待共享结果（单飞合并，防缓存击穿）。
    private static readonly SingleFlight<string, ApiPerformanceResponse> Inflight = new();

    [HttpGet("api/performance")]
    public async Task<ActionResult<ApiPerformanceResponse>> Get(
        [FromQuery] string? range,
        [FromQuery] string? search,
        [FromQuery] string? sortBy,
        [FromQuery] string? sortDir,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 10,
        CancellationToken cancellationToken = default)
    {
        var key = $"perf:{range}:{search}:{sortBy}:{sortDir}:{page}:{pageSize}";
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
