using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Authorize]
public sealed class ApiLogsController(ApiLogService logs, PlatformAdminService platformAdmins) : ControllerBase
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
        [FromQuery] string? mcp = null,
        CancellationToken cancellationToken = default)
        // AP-192：mcp=true 只看 MCP 调用日志，mcp=tools 只看实际调用工具（tools/call）的记录。
        => Ok(await logs.GetAsync(range, method, result, search, sortBy, sortDir, page, pageSize, cancellationToken, mcp));

    /// <summary>AP-272：按需查看单条 MCP 调用的请求与响应正文。</summary>
    [HttpGet("api/logs/{id:long}/payload")]
    public async Task<ActionResult<ApiLogPayloadResponse>> GetPayload(long id, CancellationToken cancellationToken = default)
    {
        var payload = await logs.GetPayloadAsync(id, cancellationToken);
        return payload is null ? NotFound() : Ok(payload);
    }

    /// <summary>AP-182：清理 API 日志，range=all 清空全部，或按 1h/24h/7d/30d 删除更早的历史记录。AP-198：mcp=true 只清理 MCP 调用日志。</summary>
    [HttpDelete("api/logs")]
    public async Task<ActionResult<ApiLogCleanupResult>> Clear(
        [FromQuery] string? range,
        [FromQuery] string? mcp,
        CancellationToken cancellationToken = default)
    {
        await platformAdmins.RequirePlatformAdminAsync(User.RequireUserId(), cancellationToken);
        return Ok(await logs.ClearAsync(range, cancellationToken, mcp));
    }
}
