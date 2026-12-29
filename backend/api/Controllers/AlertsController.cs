using AgentPilot.Api.Contracts;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-296：系统告警列表与确认。</summary>
[ApiController]
[Authorize]
[Route("api/alerts")]
public sealed class AlertsController(SystemAlertQueryService alerts) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<SystemAlertPageResponse>> Get(
        [FromQuery] string? status,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
        => Ok(await alerts.GetAsync(status, page, pageSize, cancellationToken));

    [HttpPost("{id:long}/ack")]
    public async Task<ActionResult<SystemAlertDto>> Ack(long id, CancellationToken cancellationToken)
    {
        var user = User.Identity?.Name ?? User.FindFirst(System.Security.Claims.ClaimTypes.Email)?.Value;
        var alert = await alerts.AcknowledgeAsync(id, user, cancellationToken);
        return alert is null ? NotFound() : Ok(alert);
    }

    [HttpPost("ack-all")]
    public async Task<ActionResult<object>> AckAll(CancellationToken cancellationToken)
    {
        var user = User.Identity?.Name ?? User.FindFirst(System.Security.Claims.ClaimTypes.Email)?.Value;
        var count = await alerts.AcknowledgeAllAsync(user, cancellationToken);
        return Ok(new { acknowledged = count });
    }
}
