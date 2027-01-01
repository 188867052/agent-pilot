using System.ComponentModel.DataAnnotations;

namespace AgentPilot.Api.Contracts;

public sealed record LoginRequest(
    [Required, EmailAddress, MaxLength(320)] string Email,
    [Required, MinLength(1), MaxLength(128)] string Password);

public sealed record AuthResponse(string AccessToken, UserDto User);

public sealed record UserDto(int Id, string Email, string DisplayName, string AvatarColor, bool IsPlatformAdmin = false);

/// <summary>AP-275：我的账号允许修改显示名称与头像颜色，邮箱作为 SSO 身份保持只读。</summary>
public sealed record UpdateProfileRequest(string DisplayName, string AvatarColor);
