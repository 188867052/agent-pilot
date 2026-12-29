namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-309：字符串归一化公共实现。原先 IssueService / ProjectService / SprintService 各自复制了一份
/// 完全相同的私有 TextOrNull，现统一收敛到这里，避免同一规则多处漂移。
/// </summary>
public static class TextValue
{
    /// <summary>空白字符串归一为 null，否则返回去首尾空白后的值。</summary>
    public static string? OrNull(string? value)
        => string.IsNullOrWhiteSpace(value) ? null : value.Trim();
}
