namespace AgentPilot.Api.Models;

/// <summary>
/// 工作流状态。看板列就是状态，用户可以通过增删改列来自定义工作流。
/// </summary>
public sealed class BoardColumn
{
    public int Id { get; set; }

    public int ProjectId { get; set; }
    public Project? Project { get; set; }

    public required string Name { get; set; }
    public ColumnCategory Category { get; set; }
    public int SortOrder { get; set; }

    /// <summary>WIP 上限，仅用于看板提示，不阻止拖拽。</summary>
    public int? WipLimit { get; set; }

    public List<Issue> Issues { get; set; } = [];
}
