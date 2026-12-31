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
        // AP-362：缓存键归一化——与 ApiPerformanceService.GetAsync 口径一致（range 去空白小写、search 去空白、
        // sortBy/sortDir 去空白小写），避免大小写 / 首尾空格不同产生多份缓存与单飞键。
        var normalizedRange = NormalizeRange(range);
        var normalizedSearch = NormalizeSearch(search);
        var normalizedSortBy = NormalizeToken(sortBy);
        var normalizedSortDir = NormalizeToken(sortDir);
        var key = BuildCacheKey(range, search, sortBy, sortDir, page, pageSize);
        var result = await Inflight.RunAsync(
            key,
            token => cache.GetOrCreateAsync(
                CacheScopes.Logs,
                key,
                OverviewTtl,
                innerToken => performance.GetAsync(
                    normalizedRange, normalizedSearch, normalizedSortBy, normalizedSortDir, page, pageSize, innerToken),
                token),
            cancellationToken);
        return Ok(result);
    }

    /// <summary>AP-362：性能面板缓存键（含单飞键）统一归一化，确保同一查询只对应一份缓存。</summary>
    internal static string BuildCacheKey(string? range, string? search, string? sortBy, string? sortDir, int page, int pageSize)
        => $"perf:{NormalizeRange(range)}:{NormalizeSearch(search)}:{NormalizeToken(sortBy)}:{NormalizeToken(sortDir)}:{page}:{pageSize}";

    private static string NormalizeRange(string? range) => (range ?? string.Empty).Trim().ToLowerInvariant();

    private static string NormalizeSearch(string? search) => (search ?? string.Empty).Trim();

    private static string NormalizeToken(string? value) => (value ?? string.Empty).Trim().ToLowerInvariant();
}
