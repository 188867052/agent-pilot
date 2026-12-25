using System.Net;
using System.Text;
using System.Text.Json;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace AgentPilot.Api.Tests;

/// <summary>
/// SSO 首次登录自动加成员的规则：只有管理员 / Agent 白名单账号进入项目，
/// 其他 SSO 账号只创建影子账号，不自动成为任何项目的成员。
/// </summary>
public sealed class SsoMemberSyncTests
{
    [Theory]
    [InlineData("admin@sso.com", true)]
    [InlineData("agent@sso.com", true)]
    [InlineData("ADMIN@SSO.COM", true)]
    [InlineData("demo@sso.com", false)]
    [InlineData("teammate@example.com", false)]
    public void IsAutoJoinAllowed_OnlyAdminAndAgentWhitelist(string email, bool expected)
    {
        var config = BuildConfiguration();
        Assert.Equal(expected, SsoClient.IsAutoJoinAllowed(email, config));
    }

    [Fact]
    public async Task RedeemAsync_NonWhitelistedSsoUser_DoesNotJoinProjects()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var db = database.CreateContext();

        var client = CreateClient(db, "demo@sso.com", "演示用户");
        var result = await client.RedeemAsync("ticket", "state", "/", CancellationToken.None);

        Assert.True(result.Success);
        Assert.True(await db.Users.AnyAsync(user => user.Email == "demo@sso.com"));
        Assert.False(await db.ProjectMembers.AnyAsync(member => member.User!.Email == "demo@sso.com"));
    }

    [Theory]
    [InlineData("admin@sso.com", "管理员", "Admin")]
    [InlineData("ADMIN@SSO.COM", "管理员", "Admin")]
    [InlineData("agent@sso.com", "Agent", "Agent")]
    [InlineData("teammate@example.com", "队友", "队友")]
    [InlineData("teammate@example.com", "", "teammate")]
    public void ResolveDisplayName_UsesFriendlyNamesForAdmins(string email, string fromSso, string expected)
    {
        Assert.Equal(expected, SsoClient.ResolveDisplayName(email, fromSso));
    }

    [Fact]
    public async Task RedeemAsync_AgentJoinsEveryProjectAsAdmin()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var db = database.CreateContext();

        var client = CreateClient(db, "agent@sso.com", "Agent");
        var result = await client.RedeemAsync("ticket", "state", "/", CancellationToken.None);

        Assert.True(result.Success);
        var projectCount = await db.Projects.CountAsync();
        var memberships = await db.ProjectMembers
            .Where(member => member.User!.Email == "agent@sso.com")
            .ToListAsync();
        Assert.Equal(projectCount, memberships.Count);
        Assert.All(memberships, member => Assert.Equal(ProjectRole.Admin, member.Role));
    }

    private static SsoClient CreateClient(AppDbContext db, string email, string displayName)
    {
        var configuration = BuildConfiguration();
        var http = new HttpClient(new StubHandler(email, displayName));
        return new SsoClient(
            http,
            configuration,
            db,
            new PasswordHasher<User>(),
            new TokenService(configuration),
            Microsoft.Extensions.Logging.Abstractions.NullLogger<SsoClient>.Instance);
    }

    private static IConfiguration BuildConfiguration() => new ConfigurationBuilder()
        .AddInMemoryCollection(new Dictionary<string, string?>
        {
            ["Bootstrap:AdminEmail"] = "admin@sso.com,agent@sso.com",
            ["Jwt:Key"] = "test-secret-key-with-at-least-32-characters",
            ["Jwt:Issuer"] = "AgentPilot.Api",
            ["Jwt:Audience"] = "AgentPilot.Web",
            ["Sso:ServerUrl"] = "http://localhost:5083",
            ["Sso:ClientId"] = "agent-pilot",
            ["Sso:ClientSecret"] = "secret",
            ["Sso:RedirectUri"] = "http://localhost/api/auth/sso/callback"
        })
        .Build();

    private sealed class StubHandler(string email, string displayName) : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(
            HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var json = JsonSerializer.Serialize(new
            {
                email,
                displayName,
                sessionHash = "test-session"
            });
            return Task.FromResult(new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent(json, Encoding.UTF8, "application/json")
            });
        }
    }
}
