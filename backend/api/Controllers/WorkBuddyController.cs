using System.Net;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-261：WorkBuddy 开放平台对接（应用凭据配置、OAuth 授权、在线状态查询、本机任务下发）。</summary>
[ApiController]
[Authorize]
[Route("api/workbuddy")]
public sealed class WorkBuddyController(WorkBuddyOpenPlatformService workBuddy, WorkBuddySendJobService sendJobs) : ControllerBase
{
    [HttpGet("config")]
    public async Task<ActionResult<WorkBuddyConfigDto>> GetConfig(CancellationToken cancellationToken)
        => Ok(await workBuddy.GetConfigAsync(DefaultRedirectUri(), cancellationToken));

    [HttpPut("config")]
    public async Task<ActionResult<WorkBuddyConfigDto>> SaveConfig(
        SaveWorkBuddyConfigRequest request,
        CancellationToken cancellationToken)
        => Ok(await workBuddy.SaveConfigAsync(request, DefaultRedirectUri(), cancellationToken));

    [HttpPost("authorize-url")]
    public async Task<ActionResult<WorkBuddyAuthorizeUrlDto>> CreateAuthorizeUrl(CancellationToken cancellationToken)
        => Ok(await workBuddy.CreateAuthorizeUrlAsync(DefaultRedirectUri(), cancellationToken));

    /// <summary>WorkBuddy OAuth 2.1 授权回调：用户在 WorkBuddy 授权页确认后由浏览器 302 到这里（匿名可访问，靠一次性 state 防 CSRF）。</summary>
    [AllowAnonymous]
    [HttpGet("callback")]
    public async Task<ContentResult> Callback(
        [FromQuery] string? code,
        [FromQuery] string? state,
        [FromQuery] string? error,
        [FromQuery] string? errorDescription,
        CancellationToken cancellationToken)
    {
        var (success, message) = await workBuddy.HandleCallbackAsync(code, state, error, errorDescription, cancellationToken);
        var title = success ? "WorkBuddy 授权成功" : "WorkBuddy 授权失败";
        var color = success ? "#1a7f37" : "#b42318";
        var html = $"""
            <!DOCTYPE html>
            <html lang="zh-CN">
            <head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>{title}</title></head>
            <body style="font-family:system-ui,-apple-system,'Segoe UI','Microsoft YaHei',sans-serif;margin:0;padding:48px 16px;background:#f6f8fa;color:#1f2328;">
              <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #d0d7de;border-radius:12px;padding:28px 32px;box-shadow:0 6px 24px rgba(31,35,40,.08);">
                <h1 style="margin:0 0 12px;font-size:20px;color:{color};">{WebUtility.HtmlEncode(title)}</h1>
                <p style="margin:0 0 20px;line-height:1.7;">{WebUtility.HtmlEncode(message)}</p>
                <p style="margin:0 0 8px;color:#57606a;font-size:14px;">可以关闭此页面并返回 Agent Pilot 的「设置 → Agent 管理 → WorkBuddy 本机任务」继续操作。</p>
                <button type="button" onclick="window.close()" style="margin-top:8px;padding:8px 16px;border-radius:8px;border:1px solid #d0d7de;background:#f6f8fa;cursor:pointer;">关闭本页</button>
              </div>
            </body>
            </html>
            """;
        return Content(html, "text/html; charset=utf-8");
    }

    [HttpGet("status")]
    public async Task<ActionResult<WorkBuddyStatusDto>> GetStatus(CancellationToken cancellationToken)
        => Ok(await workBuddy.GetStatusAsync(cancellationToken));

    /// <summary>
    /// AP-296：任务下发改为异步作业，提交后立即返回 202 与作业快照（jobId/status），不再同步占用请求线程等待本机执行；
    /// 客户端用 GET /api/workbuddy/send/{id} 轮询作业状态与结果。
    /// </summary>
    [HttpPost("send")]
    public async Task<ActionResult<WorkBuddySendJobDto>> Send(
        WorkBuddySendRequest request,
        CancellationToken cancellationToken)
    {
        var job = await sendJobs.EnqueueAsync(request, User.RequireUserId(), DefaultRedirectUri(), cancellationToken);
        return Accepted($"/api/workbuddy/send/{job.Id}", job);
    }

    /// <summary>AP-296：查询 WorkBuddy 异步下发作业的状态与结果。</summary>
    [HttpGet("send/{id:long}")]
    public async Task<ActionResult<WorkBuddySendJobDto>> GetSendJob(long id, CancellationToken cancellationToken)
    {
        var job = await sendJobs.GetAsync(id, cancellationToken);
        return job is null ? NotFound() : Ok(job);
    }

    /// <summary>本机 worker 轮询领取待执行队列任务（frp 不通时的兜底通道，靠 X-Task-Token 鉴权）。</summary>
    [AllowAnonymous]
    [HttpPost("local-tasks/claim")]
    public async Task<ActionResult<LocalTaskDto>> ClaimLocalTask(CancellationToken cancellationToken)
    {
        var token = Request.Headers["X-Task-Token"].FirstOrDefault();
        var task = await workBuddy.ClaimLocalTaskAsync(token, cancellationToken);
        if (task is null) return NoContent();
        return Ok(task);
    }

    /// <summary>本机 worker 回写队列任务执行结果。</summary>
    [AllowAnonymous]
    [HttpPost("local-tasks/{id:long}/result")]
    public async Task<IActionResult> CompleteLocalTask(
        long id,
        LocalTaskResultRequest request,
        CancellationToken cancellationToken)
    {
        var token = Request.Headers["X-Task-Token"].FirstOrDefault();
        await workBuddy.CompleteLocalTaskAsync(id, request, token, cancellationToken);
        return Ok(new { ok = true });
    }

    /// <summary>本机 CLI 凭 X-Task-Token 调用：查询工单 / 按状态名修改状态 / 追加评论（指令自动附带上下文时使用）。</summary>
    [AllowAnonymous]
    [HttpPost("local-actions")]
    public async Task<ActionResult<LocalTaskActionResponseDto>> LocalAction(
        LocalTaskActionRequest request,
        CancellationToken cancellationToken)
    {
        var token = Request.Headers["X-Task-Token"].FirstOrDefault();
        return Ok(await workBuddy.ExecuteLocalTaskActionAsync(request, token, cancellationToken));
    }

    private string DefaultRedirectUri()
        => $"{Request.Scheme}://{Request.Host}{WorkBuddyOpenPlatformService.CallbackPath}";
}
