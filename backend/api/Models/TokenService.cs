using System.IdentityModel.Tokens.Jwt;
using System.Security.Claims;
using System.Security.Cryptography;
using System.Text;
using Microsoft.IdentityModel.Tokens;

namespace AgentPilot.Api.Models;

public sealed class TokenService(IConfiguration configuration)
{
    /// <summary>密码哈希指纹；改密码后旧 token 立即失效。</summary>
    public const string PasswordStampClaim = "pwd_stamp";

    /// <summary>SSO 会话哈希；带此 claim 的 token 会随 SSO 全局登出立即失效。</summary>
    public const string SsoSessionClaim = "sso_sid";

    public static string PasswordStamp(string passwordHash)
        => Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(passwordHash)))[..32].ToLowerInvariant();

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
        var key = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(configuration["Jwt:Key"]!));
        var credentials = new SigningCredentials(key, SecurityAlgorithms.HmacSha256);
        var token = new JwtSecurityToken(
            issuer: configuration["Jwt:Issuer"],
            audience: configuration["Jwt:Audience"],
            claims: claims,
            expires: DateTime.UtcNow.AddHours(8),
            signingCredentials: credentials);
        return new JwtSecurityTokenHandler().WriteToken(token);
    }
}
