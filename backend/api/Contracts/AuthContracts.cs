using System.ComponentModel.DataAnnotations;

namespace JiraLite.Api.Contracts;

public sealed record LoginRequest(
    [Required, EmailAddress, MaxLength(320)] string Email,
    [Required, MinLength(1), MaxLength(128)] string Password);

public sealed record AuthResponse(string AccessToken, UserDto User);

public sealed record UserDto(int Id, string Email, string DisplayName, string AvatarColor);
