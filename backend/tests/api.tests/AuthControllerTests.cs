using System.Security.Claims;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace AgentPilot.Api.Tests;

public sealed class AuthControllerTests
{
    [Fact]
    public async Task UpdateMe_AP275_PersistsDisplayNameAndAvatarColor_EmailRemainsReadOnly()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var controller = CreateController(context, userId);

        var result = await controller.UpdateMe(new UpdateProfileRequest("Work Buddy", "#059669"), CancellationToken.None);

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var dto = Assert.IsType<UserDto>(ok.Value);
        Assert.Equal("Work Buddy", dto.DisplayName);
        Assert.Equal("#059669", dto.AvatarColor);
        Assert.Equal(TestSeed.AdminEmail, dto.Email);
        await using var verify = database.CreateContext();
        var saved = await verify.Users.SingleAsync(user => user.Id == userId);
        Assert.Equal("Work Buddy", saved.DisplayName);
        Assert.Equal("#059669", saved.AvatarColor);
    }

    [Theory]
    [InlineData("", "#2563eb")]
    [InlineData("有效名称", "blue")]
    public async Task UpdateMe_AP275_RejectsInvalidProfileFields(string displayName, string avatarColor)
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var controller = CreateController(context, userId);

        var result = await controller.UpdateMe(new UpdateProfileRequest(displayName, avatarColor), CancellationToken.None);

        Assert.IsType<BadRequestObjectResult>(result.Result);
    }

    private static AuthController CreateController(AppDbContext context, int userId)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["Jwt:Key"] = "test-secret-key-with-at-least-32-characters",
                ["Jwt:Issuer"] = "AgentPilot.Api",
                ["Jwt:Audience"] = "AgentPilot.Web"
            })
            .Build();
        return new AuthController(context, new PasswordHasher<User>(), new TokenService(configuration))
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                        [new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "test"))
                }
            }
        };
    }
}
