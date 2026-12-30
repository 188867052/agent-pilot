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
public sealed class ReleaseLogsController(ReleaseLogService logs, IAppCache cache) : ControllerBase
{
    private static readonly TimeSpan ListTtl = TimeSpan.FromSeconds(5);

    [HttpGet]
    public async Task<ActionResult<ReleaseLogPageDto>> Get(
        [FromQuery] string? search,
        [FromQuery] string? sortBy,
        [FromQuery] string? sortDir,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
    {
        // AP-224 返工：日志列表读缓存，写日志时由 AppDbContext 递增 logs 作用域版本号失效。
        var query = Request.QueryString.Value ?? string.Empty;
        var result = await cache.GetOrCreateAsync(
            CacheScopes.Logs,
            $"release-logs:{query}",
            ListTtl,
            token => logs.QueryAsync(search, sortBy, sortDir, page, pageSize, token),
            cancellationToken);
        return Ok(result);
    }

    [HttpPost]
    public async Task<ActionResult<ReleaseLogDto>> Create(
        CreateReleaseLogRequest request,
        CancellationToken cancellationToken)
        => Ok(await logs.AddAsync(request, User.RequireUserId(), cancellationToken));

    /// <summary>AP-319：为已登记但未关联 Release 工单的历史发布回填工单编号。</summary>
    [HttpPut("{id:int}/ticket")]
    public async Task<ActionResult<ReleaseLogDto>> UpdateTicket(
        int id,
        UpdateReleaseLogTicketRequest request,
        CancellationToken cancellationToken)
        => Ok(await logs.UpdateTicketKeyAsync(id, request.ReleaseTicketKey, cancellationToken));
}
