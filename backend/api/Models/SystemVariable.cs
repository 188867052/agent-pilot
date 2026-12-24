namespace AgentPilot.Api.Models;

/// <summary>AP-176：系统变量表的一行（单表 key/value，所有全局系统变量统一存放）。</summary>
public sealed class SystemVariable
{
    /// <summary>变量名，如 stats.refreshSeconds / recent.maxItems。</summary>
    public string Key { get; set; } = string.Empty;

    /// <summary>变量值（字符串存储，由使用方按语义解析）。</summary>
    public string Value { get; set; } = string.Empty;

    public DateTime UpdatedAtUtc { get; set; }
}
