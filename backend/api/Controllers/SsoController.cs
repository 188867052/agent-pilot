using Microsoft.AspNetCore.Mvc;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Controllers;

/// <summary>SSO 接入端点：下发登录入口配置、接收 SSO 回跳的票据。</summary>
[ApiController]
[Route("api/auth/sso")]
public sealed class SsoController(IConfiguration configuration, SsoClient sso, SsoSiteDirectory sites) : ControllerBase
{
    [HttpGet("config")]
    public IActionResult Config() => Ok(new
    {
        enabled = configuration.GetValue("Sso:Enabled", true),
        loginUrl = sso.BuildLoginUrl(Guid.NewGuid().ToString("N"), "/"),
        logoutUrl = sso.BuildLogoutUrl()
    });

    /// <summary>
    /// AP-217：站点切换器要展示的其它系统入口。地址全部取自 SSO 的站点登记，
    /// 代码里不再写死；SSO 不可达时返回空数组（ssoEnabled 仍为真），前端据此不渲染外链。
    /// </summary>
    [HttpGet("sites")]
    public async Task<IActionResult> Sites(CancellationToken cancellationToken)
    {
        var list = await sites.GetSitesAsync(cancellationToken);
        Response.Headers.CacheControl = "no-store";
        return Ok(new { ssoEnabled = configuration.GetValue("Sso:Enabled", true), sites = list });
    }

    /// <summary>浏览器从 SSO 带着一次性 ticket 回到这里；站内跳转由前端 /sso/callback 完成。</summary>
    [HttpGet("callback")]
    public async Task<IActionResult> Callback(
        [FromQuery] string ticket,
        [FromQuery] string? state,
        [FromQuery] string? next,
        CancellationToken cancellationToken)
    {
        if (string.IsNullOrWhiteSpace(ticket))
            return Redirect("/login?error=sso");
        var result = await sso.RedeemAsync(ticket, state ?? string.Empty, next ?? "/", cancellationToken);
        return result.Success ? Redirect(result.ValueOrError) : Redirect($"/login?error=sso&message={Uri.EscapeDataString(result.ValueOrError)}");
    }
}
