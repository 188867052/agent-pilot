using AgentPilot.Api.Contracts;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-308：业务指标面板聚合查询（状态停留时长 / 当前积压 / Agent 成功率与耗时趋势）。</summary>
[ApiController]
[Authorize]
[Route("api/business-metrics")]
public sealed class BusinessMetricsController(BusinessMetricsService metrics) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<BusinessMetricsResponse>> Get(
        [FromQuery] string? projectKey,
        [FromQuery] int days = 14,
        CancellationToken cancellationToken = default)
        => Ok(await metrics.GetAsync(projectKey, days, cancellationToken));
}
