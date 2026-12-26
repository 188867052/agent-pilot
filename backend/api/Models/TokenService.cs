using System.Security.Claims;

namespace AgentPilot.Api.Models;

/// <summary>
/// AP-251：JWT 签发薄封装，真正的签发参数与实现由公共组件库 <c>SharedKit.Security.JwtTokenService</c> 提供。
/// 本项目只保留业务 claim 约定（密码哈希指纹、SSO 会话哈希）。
/// </summary>
public sealed class TokenService
{
    /// <summary>密码哈希指纹；改密码后旧 token 立即失效。</summary>
    public const string PasswordStampClaim = SharedKit.Security.JwtTokenService.PasswordStampClaim;

    /// <summary>SSO 会话哈希；带此 claim 的 token 会随 SSO 全局登出立即失效。</summary>
    public const string SsoSessionClaim = "sso_sid";

    private readonly SharedKit.Security.JwtTokenService _jwt;

    public TokenService(IConfiguration configuration)
    {
        _jwt = new SharedKit.Security.JwtTokenService(new SharedKit.Security.JwtOptions
        {
            Key = configuration["Jwt:Key"]!,
            Issuer = configuration["Jwt:Issuer"] ?? string.Empty,
            Audience = configuration["Jwt:Audience"] ?? string.Empty,
            ExpiresHours = 8,
        });
    }

    public static string PasswordStamp(string passwordHash)
        => SharedKit.Security.JwtTokenService.PasswordStamp(passwordHash);

    public string Create(User user, string? ssoSessionHash = null)
    {
        var claims = new List<Claim>
        {
            new(ClaimTypes.NameIdentifier, user.Id.ToString()),
            new(ClaimTypes.Email, user.Email),
            new(ClaimTypes.Name, user.DisplayName),
            new(PasswordStampClaim, PasswordStamp(user.PasswordHash))
        };
        if (!string.IsNullOrWhiteSpace(ssoSessionHash))
            claims.Add(new Claim(SsoSessionClaim, ssoSessionHash));
        return _jwt.CreateToken(claims, DateTime.UtcNow.AddHours(8));
    }
}
