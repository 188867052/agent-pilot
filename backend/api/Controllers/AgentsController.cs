using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-211：Agent 管理（状态查看、登记/心跳上报、指令下发与确认）。</summary>
[ApiController]
[Authorize]
[Route("api/agents")]
public sealed class AgentsController(AgentManagementService agents, PlatformAdminService platformAdmins, IServiceScopeFactory scopeFactory, ILogger<AgentsController> logger) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<AgentDto>>> Get(
        [FromQuery] string? search,
        CancellationToken cancellationToken)
        => Ok(await agents.ListAsync(search, cancellationToken));

    [HttpPost]
    public async Task<ActionResult<AgentDto>> Register(
        RegisterAgentRequest request,
        CancellationToken cancellationToken)
        => Ok(await agents.RegisterAsync(request, User.RequireUserId(), cancellationToken));

    /// <summary>AP-384：Agent 配置列表（显示名称、项目角色、生效提示词、来源与实时状态）。</summary>
    [HttpGet("configs")]
    public async Task<ActionResult<IReadOnlyList<AgentConfigDto>>> Configs(
        [FromQuery] string? search,
        CancellationToken cancellationToken)
        => Ok(await agents.ListConfigsAsync(search, cancellationToken));

    /// <summary>AP-384：按名称获取单个 Agent 配置与生效提示词。</summary>
    [HttpGet("configs/{name}")]
    public async Task<ActionResult<AgentConfigDto>> Config(
        string name,
        CancellationToken cancellationToken)
        => Ok(await agents.GetConfigAsync(name, cancellationToken));

    /// <summary>AP-384：项目角色默认提示词列表。</summary>
    [HttpGet("role-prompts")]
    public async Task<ActionResult<IReadOnlyList<AgentRolePromptDto>>> RolePrompts(CancellationToken cancellationToken)
        => Ok(await agents.ListRolePromptsAsync(cancellationToken));

    /// <summary>AP-384：保存项目角色默认提示词。AP-388：仅平台管理员可调用。</summary>
    [HttpPut("role-prompts")]
    public async Task<ActionResult<AgentRolePromptDto>> SaveRolePrompt(
        SaveAgentRolePromptRequest request,
        CancellationToken cancellationToken)
    {
        await platformAdmins.RequirePlatformAdminAsync(User.RequireUserId(), cancellationToken);
        return Ok(await agents.SaveRolePromptAsync(request, cancellationToken));
    }

    /// <summary>AP-384：新增 Agent 配置（支持 CopyFrom 复制已有 Agent）。AP-388：仅平台管理员可调用。</summary>
    [HttpPost("configs")]
    public async Task<ActionResult<AgentConfigDto>> CreateConfig(
        CreateAgentRequest request,
        CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        await platformAdmins.RequirePlatformAdminAsync(userId, cancellationToken);
        return Ok(await agents.CreateAsync(request, userId, cancellationToken));
    }

    /// <summary>AP-384：修改 Agent 显示名称、项目角色与提示词。AP-388：仅平台管理员可调用。</summary>
    [HttpPut("configs/{id:long}")]
    public async Task<ActionResult<AgentConfigDto>> UpdateConfig(
        long id,
        UpdateAgentRequest request,
        CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        await platformAdmins.RequirePlatformAdminAsync(userId, cancellationToken);
        return Ok(await agents.UpdateAsync(id, request, userId, cancellationToken));
    }

    /// <summary>AP-384：复制已有 Agent 新增配置。AP-388：仅平台管理员可调用。</summary>
    [HttpPost("configs/{id:long}/duplicate")]
    public async Task<ActionResult<AgentConfigDto>> DuplicateConfig(
        long id,
        [FromQuery] string newName,
        CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        await platformAdmins.RequirePlatformAdminAsync(userId, cancellationToken);
        return Ok(await agents.DuplicateAsync(id, newName, userId, cancellationToken));
    }

    [HttpPost("heartbeat")]
    public async Task<ActionResult<AgentDto>> Heartbeat(
        HeartbeatRequest request,
        CancellationToken cancellationToken)
        => Ok(await agents.HeartbeatAsync(request, User.RequireUserId(), cancellationToken));

    /// <summary>AP-281：心跳检测接口（检查 Agent 是否按每 5 分钟一次上报工作状态）。</summary>
    [HttpGet("heartbeat-check")]
    public async Task<ActionResult<AgentHeartbeatCheckDto>> HeartbeatCheck(
        [FromQuery] string? name,
        CancellationToken cancellationToken)
        => Ok(await agents.CheckHeartbeatsAsync(name, cancellationToken));

    /// <summary>AP-282：活跃 Agent 列表（MCP 设置页「活跃 Agent」面板展示上报时间、正在处理的任务等）。</summary>
    [HttpGet("active")]
    public async Task<ActionResult<ActiveAgentListDto>> Active(CancellationToken cancellationToken)
        => Ok(await agents.ListActiveAgentsAsync(cancellationToken));

    [HttpGet("commands")]
    public async Task<ActionResult<IReadOnlyList<AgentCommandDto>>> Commands(
        [FromQuery] string? agentName,
        [FromQuery] string? status,
        [FromQuery] int limit = 50,
        CancellationToken cancellationToken = default)
        => Ok(await agents.ListCommandsAsync(agentName, status, limit, cancellationToken));

    /// <summary>AP-279：Agent 指令记录分页查询（关键词搜索 + 表头排序 + 分页）。</summary>
    [HttpGet("commands/paged")]
    public async Task<ActionResult<AgentCommandPageDto>> CommandPage(
        [FromQuery] string? search,
        [FromQuery] string? agentName,
        [FromQuery] string? status,
        [FromQuery] string? sortBy,
        [FromQuery] string? sortDir,
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = 20,
        CancellationToken cancellationToken = default)
        => Ok(await agents.QueryCommandsAsync(search, agentName, status, sortBy, sortDir, page, pageSize, cancellationToken));

    [HttpPost("commands")]
    public async Task<ActionResult<AgentCommandDto>> CreateCommand(
        CreateAgentCommandRequest request,
        CancellationToken cancellationToken)
    {
        var created = await agents.CreateCommandAsync(request, User.RequireUserId(), cancellationToken);
        if (string.Equals(created.CommandType, AgentManagementService.CommandInstruction, StringComparison.OrdinalIgnoreCase))
        {
            // AP-280：发给 WorkBuddy 本机 Agent 的指令异步转交本机 CLI 执行，避免长期停在「待领取」。
            var commandId = created.Id;
            _ = Task.Run(async () =>
            {
                try
                {
                    using var scope = scopeFactory.CreateScope();
                    var workBuddy = scope.ServiceProvider.GetRequiredService<WorkBuddyOpenPlatformService>();
                    await workBuddy.DispatchInstructionCommandAsync(commandId, CancellationToken.None);
                }
                catch (Exception exception)
                {
                    logger.LogError(exception, "Dispatch WorkBuddy agent command {CommandId} failed", commandId);
                }
            }, CancellationToken.None);
        }
        return Ok(created);
    }

    [HttpPost("commands/{id:long}/ack")]
    public async Task<ActionResult<AgentCommandDto>> AckCommand(
        long id,
        AckAgentCommandRequest request,
        CancellationToken cancellationToken)
        => Ok(await agents.AckCommandAsync(id, request, User.RequireUserId(), cancellationToken));

    /// <summary>AP-354：清理离线 Agent（删除心跳超时的离线 Agent 及其心跳历史记录）。AP-374：仅平台管理员可调用。</summary>
    [HttpPost("purge-offline")]
    public async Task<ActionResult<PurgeOfflineAgentsResultDto>> PurgeOffline(CancellationToken cancellationToken)
    {
        await platformAdmins.RequirePlatformAdminAsync(User.RequireUserId(), cancellationToken);
        return Ok(await agents.PurgeOfflineAsync(cancellationToken));
    }
}
