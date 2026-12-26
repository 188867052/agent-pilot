using System.Net.Http.Json;
using System.Security.Cryptography;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-251：SSO 登录/登出地址拼接改由公共组件库 <c>SharedKit.Auth.SsoClient</c> 提供（<c>BuildLoginUrl</c> / <c>BuildLogoutUrl</c>）。
/// 票据校验仍保留本项目实现：本项目需要 SSO 返回的 <c>sessionHash</c> 写入 token 的 <c>sso_sid</c> claim，
/// 用于 SSO 全局登出即时失效（SsoSessionValidator）；SharedKit 1.1.0 的 <c>SsoIdentity</c> 只有 Email/DisplayName，
/// 尚不包含 SessionHash，待共享包补充后再切换为 <c>ValidateTicketAsync</c>。
/// 校验通过后按邮箱查找或创建本地影子账号，再签发本站 JWT。
/// </summary>
public sealed class SsoClient
{
    private readonly HttpClient http;
    private readonly IConfiguration configuration;
    private readonly AppDbContext db;
    private readonly IPasswordHasher<User> passwordHasher;
    private readonly TokenService tokens;
    private readonly ILogger<SsoClient> logger;
    private readonly SsoOptions config;
    private readonly SharedKit.Auth.SsoClient shared;

    public SsoClient(
        HttpClient http,
        IConfiguration configuration,
        AppDbContext db,
        IPasswordHasher<User> passwordHasher,
        TokenService tokens,
        ILogger<SsoClient> logger,
        IOptions<SsoOptions>? ssoOptions = null)
    {
        this.http = http;
        this.configuration = configuration;
        this.db = db;
        this.passwordHasher = passwordHasher;
        this.tokens = tokens;
        this.logger = logger;
        config = ssoOptions?.Value ?? SsoOptions.FromConfiguration(configuration);
        shared = new SharedKit.Auth.SsoClient(new SharedKit.Auth.SsoOptions
        {
            ServerUrl = config.ServerUrl,
            ClientId = config.ClientId,
            ClientSecret = config.ClientSecret,
            RedirectUri = config.RedirectUri,
            AllowInvalidCertificate = true,
        }, http);
    }

    private string ServerUrl => config.ServerUrl.TrimEnd('/');
    private string ClientId => config.ClientId;
    private string ClientSecret => config.ClientSecret;
    private string RedirectUri => config.RedirectUri;

    public string BuildLoginUrl(string state, string next) => shared.BuildLoginUrl(state, next);

    public string BuildLogoutUrl() => shared.BuildLogoutUrl();

    public async Task<SsoResult> RedeemAsync(
        string ticket, string state, string next, CancellationToken cancellationToken)
    {
        // 1. 服务器到服务器校验票据（clientSecret 不下发浏览器）；保留 sessionHash 供 SSO 全局登出校验。
        var response = await http.PostAsJsonAsync($"{ServerUrl}/api/sso/tickets/validate", new
        {
            ticket,
            clientId = ClientId,
            clientSecret = ClientSecret,
            redirectUri = RedirectUri
        }, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            logger.LogWarning("SSO ticket validation failed with status {Status}", (int)response.StatusCode);
            return SsoResult.Failed("单点登录票据无效或已过期，请重新登录。");
        }

        var identity = await response.Content.ReadFromJsonAsync<SsoIdentity>(cancellationToken);
        if (identity is null || string.IsNullOrWhiteSpace(identity.Email))
            return SsoResult.Failed("单点登录未返回有效身份。");

        // 2. 按邮箱查找或创建本地影子账号。
        var email = identity.Email.Trim().ToLowerInvariant();
        var user = await db.Users.SingleOrDefaultAsync(x => x.Email == email, cancellationToken);
        if (user is null)
        {
            user = new User
            {
                Email = email,
                DisplayName = ResolveDisplayName(email, identity.DisplayName),
                PasswordHash = string.Empty,
                AvatarColor = "#2563eb",
                CreatedAtUtc = DateTime.UtcNow
            };
            user.PasswordHash = passwordHasher.HashPassword(user, RandomPassword());
            db.Users.Add(user);
            await db.SaveChangesAsync(cancellationToken);
        }

        // 2b. 首次 SSO 登录时只把管理员 / Agent 影子账号加入现有项目。
        // 白名单来自 Bootstrap:AdminEmail（含 agent@sso.com），其他 SSO 账号不自动成为项目成员；
        // 已有成员关系不覆盖，人工添加的角色保持不变。
        if (!await db.ProjectMembers.AnyAsync(m => m.UserId == user.Id, cancellationToken)
            && IsAutoJoinAllowed(email, configuration))
        {
            var projectIds = await db.Projects.Select(p => p.Id).ToListAsync(cancellationToken);
            foreach (var projectId in projectIds)
                db.ProjectMembers.Add(new ProjectMember
                {
                    ProjectId = projectId,
                    UserId = user.Id,
                    Role = ProjectRole.Admin,
                    JoinedAtUtc = DateTime.UtcNow
                });
            await db.SaveChangesAsync(cancellationToken);
        }

        // 3. 构造仅供本站使用的 token；带上 SSO 会话哈希，退出登录时全局失效。
        var token = tokens.Create(user, identity.SessionHash);
        var fragment = string.Join('&', new[]
        {
            $"accessToken={Uri.EscapeDataString(token)}",
            $"email={Uri.EscapeDataString(email)}",
            $"state={Uri.EscapeDataString(state ?? string.Empty)}",
            $"next={Uri.EscapeDataString(SafeNext(next))}"
        });
        return SsoResult.Ok($"/sso/callback#{fragment}");
    }

    /// <summary>
    /// SSO 影子账号的显示名：管理员与 Agent 用友好名（Admin / Agent），界面上不展示邮箱。
    /// 其余账号沿用 SSO 返回的显示名，缺失时退回邮箱前缀。
    /// </summary>
    public static string ResolveDisplayName(string email, string? fromSso)
    {
        if (string.Equals(email, "admin@sso.com", StringComparison.OrdinalIgnoreCase)) return "Admin";
        if (string.Equals(email, "agent@sso.com", StringComparison.OrdinalIgnoreCase)) return "Agent";
        return string.IsNullOrWhiteSpace(fromSso) ? email.Split('@')[0] : fromSso;
    }

    /// <summary>SSO 自动加项目成员的白名单：配置中的管理员邮箱（含 Agent）。</summary>
    public static bool IsAutoJoinAllowed(string email, IConfiguration configuration)
    {
        var allowed = (configuration["Bootstrap:AdminEmail"] ?? string.Empty)
            .Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        return allowed.Any(item => string.Equals(item, email, StringComparison.OrdinalIgnoreCase));
    }

    private static string SafeNext(string? next)
        => !string.IsNullOrEmpty(next) && next.StartsWith('/') && !next.StartsWith("//") ? next : "/";

    private static string RandomPassword()
        => Convert.ToBase64String(RandomNumberGenerator.GetBytes(32));
}

public sealed record SsoIdentity(string Email, string DisplayName, string? SessionHash);

public sealed record SsoResult(bool Success, string ValueOrError)
{
    public static SsoResult Ok(string redirect) => new(true, redirect);
    public static SsoResult Failed(string error) => new(false, error);
}
