namespace AgentPilot.Api.Models;

public sealed class User
{
    public int Id { get; set; }
    public required string Email { get; set; }
    public required string DisplayName { get; set; }
    public required string PasswordHash { get; set; }

    /// <summary>头像底色，前端按首字母生成圆形头像。</summary>
    public string AvatarColor { get; set; } = "#2563eb";

    /// <summary>AP-374：平台管理员（可执行 purge-offline、修改全局 UI 配置、清空 API 日志、确认系统告警等全局写操作）。</summary>
    public bool IsPlatformAdmin { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    public List<ProjectMember> Memberships { get; set; } = [];
}
