namespace AgentPilot.Api.Models;

/// <summary>AP-303：单个工作流状态的定义（类别 / 默认列名 / 默认中文名 / 是否计入完成 / 兼容别名）。</summary>
public sealed record StatusDefinition(
    ColumnCategory Category,
    string ColumnName,
    string Label,
    bool IsDone,
    IReadOnlyList<string> Aliases);

/// <summary>
/// AP-303：工作流状态字典单一来源。
/// 状态类别的顺序、默认列名、默认中文名与兼容别名只在这里维护；
/// 后端 MCP、自动回退、本地任务动作、状态字典接口与前端契约测试都以此为准。
/// 增删或改名状态时只改这里（以及对外契约测试的期望表）。
/// </summary>
public static class StatusDictionary
{
    public static readonly IReadOnlyList<StatusDefinition> All =
    [
        new(ColumnCategory.Draft, "Draft", "草稿", false, ["草稿", "draft"]),
        new(ColumnCategory.Todo, "Todo", "待办", false, ["To Do", "待办", "待处理", "todo", "to do", "to-do"]),
        new(ColumnCategory.InProgress, "In Progress", "进行中", false, ["进行中", "处理中", "in progress", "inprogress", "doing", "progress"]),
        new(ColumnCategory.WaitingReply, "Waiting Reply", "待回复", false, ["待回复", "等待回复", "等待答复", "待答复", "waiting reply", "waitingreply"]),
        new(ColumnCategory.PendingRelease, "Pending Release", "待发布", false, ["待发布", "等待发布", "pending release", "pendingrelease"]),
        new(ColumnCategory.Testing, "Testing", "待测试", false, ["待测试", "测试中", "等待测试", "testing"]),
        new(ColumnCategory.PendingReview, "Pending Verification", "待验收", true, ["Pending Review", "Done", "待验收", "已完成", "待检测", "待验证", "验收中", "pending verification", "pending review", "pendingreview", "pendingverification", "done"]),
        new(ColumnCategory.Closed, "Closed", "已关闭", true, ["已关闭", "关闭", "closed", "resolved"]),
    ];

    private static readonly Dictionary<ColumnCategory, StatusDefinition> ByCategory = All.ToDictionary(item => item.Category);

    public static StatusDefinition Get(ColumnCategory category) => ByCategory[category];

    /// <summary>状态类别的默认中文名（如 InProgress → 进行中）。</summary>
    public static string Label(ColumnCategory category) => ByCategory[category].Label;

    /// <summary>可空类别的默认中文名，未知类别返回「未知」。</summary>
    public static string LabelOf(ColumnCategory? category) => category is null ? "未知" : Label(category.Value);

    /// <summary>状态类别的默认英文列名（如 PendingReview → Pending Verification）。</summary>
    public static string ColumnName(ColumnCategory category) => ByCategory[category].ColumnName;

    /// <summary>按列名或别名（中文 / 英文 / 旧列名，忽略大小写和首尾空白）解析状态类别，无法识别返回 null。</summary>
    public static ColumnCategory? ResolveCategory(string? name)
    {
        var trimmed = (name ?? string.Empty).Trim();
        if (trimmed.Length == 0) return null;
        foreach (var definition in All)
        {
            if (string.Equals(definition.ColumnName, trimmed, StringComparison.OrdinalIgnoreCase)) return definition.Category;
            if (definition.Aliases.Any(alias => string.Equals(alias, trimmed, StringComparison.OrdinalIgnoreCase))) return definition.Category;
        }
        return null;
    }

    /// <summary>
    /// 把看板列名或别名解析到项目实际列：先按列名精确匹配（忽略大小写），
    /// 再按 <see cref="ResolveCategory"/> 解析出的类别匹配同类别列。供 MCP 与本地任务动作共用。
    /// </summary>
    public static T? MatchColumn<T>(
        IEnumerable<T> columns,
        string? name,
        Func<T, string> columnName,
        Func<T, ColumnCategory> category) where T : class
    {
        var trimmed = (name ?? string.Empty).Trim();
        if (trimmed.Length == 0) return null;
        var list = columns as IReadOnlyList<T> ?? columns.ToList();
        var direct = list.FirstOrDefault(item => string.Equals(columnName(item), trimmed, StringComparison.OrdinalIgnoreCase));
        if (direct is not null) return direct;
        var resolved = ResolveCategory(trimmed);
        return resolved is null ? null : list.FirstOrDefault(item => category(item) == resolved.Value);
    }

    /// <summary>
    /// 把后端列名 / 别名转为默认中文名；自定义列名保持原样（自动回退日志、本地任务回执等文案使用）。
    /// </summary>
    public static string LabelForColumnName(string? columnName)
    {
        var trimmed = (columnName ?? string.Empty).Trim();
        if (trimmed.Length == 0) return string.Empty;
        var category = ResolveCategory(trimmed);
        return category is null ? trimmed : Label(category.Value);
    }
}
