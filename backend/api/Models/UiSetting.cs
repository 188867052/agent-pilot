namespace AgentPilot.Api.Models;

/// <summary>AP-253：界面展示配置的一行（全局配置 ScopeKey='global'，个人配置 ScopeKey='user:{userId}'）。</summary>
public sealed class UiSetting
{
    public string ScopeKey { get; set; } = string.Empty;

    /// <summary>配置项标识：status-config / nav-visibility / board-columns / agent-roles / table-columns / list-filters / settings-pagination。</summary>
    public string Key { get; set; } = string.Empty;

    /// <summary>配置值（JSON 文本）。</summary>
    public string Value { get; set; } = string.Empty;

    public DateTime UpdatedAtUtc { get; set; }

    public string? UpdatedBy { get; set; }
}
