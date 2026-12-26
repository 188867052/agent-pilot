using AgentPilot.Api.Contracts;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-164：服务管理里唯一一个定时任务（超时未更新 In Progress 自动回退）的配置、日志与手动触发。</summary>
[ApiController]
[Authorize]
[Route("api/automation/stale-issue-task")]
public sealed class AutomationController(StaleIssueAutomationService automation) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<AutomationTaskStateDto>> Get(CancellationToken cancellationToken)
        => Ok(await automation.GetStateAsync(cancellationToken));

    [HttpPut]
    public async Task<ActionResult<AutomationTaskStateDto>> Update(
        UpdateAutomationTaskRequest request,
        CancellationToken cancellationToken)
        => Ok(await automation.UpdateSettingsAsync(request.Enabled, request.ThresholdHours, cancellationToken));

    [HttpGet("logs")]
    public async Task<ActionResult<AutomationRunLogPageDto>> GetLogs(
        [FromQuery] int page = 1,
        [FromQuery] int pageSize = StaleIssueAutomationService.DefaultLogPageSize,
        CancellationToken cancellationToken = default)
        => Ok(await automation.GetLogsAsync(page, pageSize, cancellationToken));

    [HttpDelete("logs")]
    public async Task<ActionResult<AutomationLogCleanupResultDto>> ClearLogs(CancellationToken cancellationToken)
        => Ok(await automation.ClearLogsAsync(cancellationToken));

    [HttpPost("run")]
    public async Task<ActionResult<AutomationRunResultDto>> Run(CancellationToken cancellationToken)
        => Ok(await automation.RunAsync("manual", cancellationToken));
}
