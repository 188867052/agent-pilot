using Microsoft.AspNetCore.Mvc;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Controllers;

/// <summary>SSO 接入端点：下发登录入口配置、接收 SSO 回跳的票据。</summary>
[ApiController]
[Route("api/auth/sso")]
public sealed class SsoController(IConfiguration configuration, SsoClient sso) : ControllerBase
{
    [HttpGet("config")]
    public IActionResult Config() => Ok(new
    {
        enabled = configuration.GetValue("Sso:Enabled", true),
        loginUrl = sso.BuildLoginUrl(Guid.NewGuid().ToString("N"), "/"),
        logoutUrl = sso.BuildLogoutUrl()
    });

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
