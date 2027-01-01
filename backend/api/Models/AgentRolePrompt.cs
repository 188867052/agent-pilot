using System.ComponentModel.DataAnnotations;

namespace AgentPilot.Api.Models;

/// <summary>AP-384：项目角色的默认提示词（Agent 未配置专属提示词时自动继承）。</summary>
public sealed class AgentRolePrompt
{
    [Key]
    [MaxLength(40)]
    public string Role { get; set; } = string.Empty;

    public string Prompt { get; set; } = string.Empty;

    public DateTime UpdatedAtUtc { get; set; }
}
