using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-308：业务指标面板聚合查询（状态停留时长 / 当前积压 / Agent 成功率与耗时趋势）。</summary>
[ApiController]
[Authorize]
[Route("api/business-metrics")]
public sealed class BusinessMetricsController(BusinessMetricsService metrics, IAppCache cache) : ControllerBase
{
    // AP-330（第二轮）：业务指标为统计面板，多条聚合查询（停留时长 / 积压 / Agent 趋势）单次 180 ms+，
    // 面板轮询与多人同时打开会重复跑全量聚合；加 15 秒读缓存（写操作按项目/全局作用域失效），
    // 并按 (projectKey, days) 做进程内单飞合并，避免缓存过期瞬间并发穿透。
    private static readonly TimeSpan MetricsTtl = TimeSpan.FromSeconds(15);
    private static readonly SingleFlight<string, BusinessMetricsResponse> Inflight = new();

    [HttpGet]
    public async Task<ActionResult<BusinessMetricsResponse>> Get(
        [FromQuery] string? projectKey,
        [FromQuery] int days = 14,
        CancellationToken cancellationToken = default)
    {
        var normalizedKey = TextValue.OrNull(projectKey)?.ToUpperInvariant();
        var scope = normalizedKey is null ? CacheScopes.Projects : CacheScopes.Project(normalizedKey);
        var normalizedDays = Math.Clamp(days, BusinessMetricsService.MinDays, BusinessMetricsService.MaxDays);
        var key = $"biz:{normalizedKey}:{normalizedDays}";
        var result = await Inflight.RunAsync(
            key,
            token => cache.GetOrCreateAsync(
                scope,
                key,
                MetricsTtl,
                innerToken => metrics.GetAsync(normalizedKey, normalizedDays, innerToken),
                token),
            cancellationToken);
        return Ok(result);
    }
}
