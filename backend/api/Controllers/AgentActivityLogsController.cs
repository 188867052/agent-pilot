using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-220：Agent 处理日志查询与登记。</summary>
[ApiController]
[Authorize]
[Route("api/agent-activity-logs")]
public sealed class AgentActivityLogsController(AgentActivityLogService logs, IAppCache cache) : ControllerBase
{
    private static readonly TimeSpan ListTtl = TimeSpan.FromSeconds(5);

    [HttpGet]
    public async Task<ActionResult<AgentActivityLogPageDto>> Get(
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
            $"agent-activity-logs:{query}",
            ListTtl,
            token => logs.QueryAsync(search, sortBy, sortDir, page, pageSize, token),
            cancellationToken);
        return Ok(result);
    }

    [HttpPost]
    public async Task<ActionResult<AgentActivityLogDto>> Create(
        CreateAgentActivityLogRequest request,
        CancellationToken cancellationToken)
        => Ok(await logs.AddAsync(request, User.RequireUserId(), cancellationToken));
}
