using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-253：界面展示配置读写接口（全局配置 + 当前用户个人配置），替代原浏览器 localStorage 直存。</summary>
[ApiController]
[Authorize]
[Route("api/ui-settings")]
public sealed class UiSettingsController(UiSettingsService settings) : ControllerBase
{
    /// <summary>当前用户可见的全部配置（全局 + 个人），返回 key → JSON 文本。</summary>
    [HttpGet]
    public async Task<ActionResult<Dictionary<string, string>>> GetAll(CancellationToken cancellationToken)
        => Ok(await settings.GetAllAsync(User.RequireUserId(), cancellationToken));

    /// <summary>保存一项配置：全局项所有登录用户共享，个人项只写当前用户自己的记录。</summary>
    [HttpPut("{key}")]
    public async Task<ActionResult<UiSettingDto>> Set(
        string key,
        UpdateUiSettingRequest request,
        CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        var updatedBy = User.Identity?.Name ?? User.FindFirst(System.Security.Claims.ClaimTypes.Email)?.Value;
        return Ok(await settings.SetAsync(key, request.Value, userId, updatedBy, cancellationToken));
    }
}
