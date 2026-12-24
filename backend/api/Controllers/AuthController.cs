using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.RateLimiting;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Controllers;

[ApiController]
[Route("api/auth")]
public sealed class AuthController(
    AppDbContext db,
    IPasswordHasher<User> passwordHasher,
    TokenService tokens) : ControllerBase
{
    [AllowAnonymous]
    [HttpPost("login")]
    [EnableRateLimiting(RateLimitPolicies.Login)]
    public async Task<ActionResult<AuthResponse>> Login(LoginRequest request, CancellationToken cancellationToken)
    {
        var email = request.Email.Trim().ToLowerInvariant();
        var user = await db.Users.SingleOrDefaultAsync(item => item.Email == email, cancellationToken);

        if (user is null || !passwordHasher.VerifyHashedPassword(user, user.PasswordHash, request.Password))
            return Unauthorized(new { message = "邮箱或密码不正确。" });

        return Ok(new AuthResponse(tokens.Create(user), Dto(user)));
    }

    [Authorize]
    [HttpGet("me")]
    public async Task<ActionResult<UserDto>> Me(CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();
        var user = await db.Users.AsNoTracking()
            .SingleOrDefaultAsync(item => item.Id == userId, cancellationToken);

        return user is null ? Unauthorized() : Ok(Dto(user));
    }

    private static UserDto Dto(User user) => new(user.Id, user.Email, user.DisplayName, user.AvatarColor);
}

[ApiController]
[Authorize]
[Route("api/users")]
public sealed class UsersController(AppDbContext db) : ControllerBase
{
    /// <summary>成员选择器用的账号列表（本地单机产品，登录后即可读取）。</summary>
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<UserDto>>> List(CancellationToken cancellationToken)
    {
        var users = await db.Users
            .AsNoTracking()
            .OrderBy(user => user.DisplayName)
            .Select(user => new UserDto(user.Id, user.Email, user.DisplayName, user.AvatarColor))
            .ToListAsync(cancellationToken);

        return Ok(users);
    }
}
