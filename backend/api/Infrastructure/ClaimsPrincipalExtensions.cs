using System.Security.Claims;

namespace AgentPilot.Api.Infrastructure;

public static class ClaimsPrincipalExtensions
{
    public static int? GetUserId(this ClaimsPrincipal principal)
        => int.TryParse(principal.FindFirstValue(ClaimTypes.NameIdentifier), out var userId) ? userId : null;

    /// <summary>取当前登录用户 Id；[Authorize] 之下调用，缺失即视为未登录。</summary>
    public static int RequireUserId(this ClaimsPrincipal principal)
        => principal.GetUserId() ?? throw new DomainException("登录状态已失效，请重新登录。", StatusCodes.Status401Unauthorized);
}
