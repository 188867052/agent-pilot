namespace AgentPilot.Api.Models;

public sealed class User
{
    public int Id { get; set; }
    public required string Email { get; set; }
    public required string DisplayName { get; set; }
    public required string PasswordHash { get; set; }

    /// <summary>头像底色，前端按首字母生成圆形头像。</summary>
    public string AvatarColor { get; set; } = "#2563eb";

    public DateTime CreatedAtUtc { get; set; }

    public List<ProjectMember> Memberships { get; set; } = [];
}
