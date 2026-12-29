namespace AgentPilot.Api.Contracts;

/// <summary>AP-303：统一状态字典条目（类别 / 默认列名 / 默认中文名 / 是否计入完成 / 兼容别名）。</summary>
public sealed record StatusDictionaryItemDto(
    string Category,
    string ColumnName,
    string Label,
    bool IsDone,
    IReadOnlyList<string> Aliases);
