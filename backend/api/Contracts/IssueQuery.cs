using AgentPilot.Api.Models;

namespace AgentPilot.Api.Contracts;

/// <summary>列表视图的筛选条件，全部来自查询字符串，未提供即不筛。</summary>
public sealed class IssueQuery
{
    public string? Search { get; set; }
    public IssueType? Type { get; set; }
    public IssuePriority? Priority { get; set; }
    public int? ColumnId { get; set; }
    public int? SprintId { get; set; }
    public int? AssigneeId { get; set; }

    /// <summary>多选筛选：逗号分隔值（如 Task,Story），与上面的单值参数可并存。</summary>
    public string? Types { get; set; }
    public string? Priorities { get; set; }
    public string? ColumnIds { get; set; }
    public string? SprintIds { get; set; }
    public string? AssigneeIds { get; set; }

    /// <summary>只看某一天（yyyy-MM-dd，按创建时间 UTC 日）新建的问题，供仪表盘日期柱状图跳转使用。</summary>
    public string? CreatedDate { get; set; }

    /// <summary>只看未分配的问题。</summary>
    public bool? Unassigned { get; set; }

    /// <summary>只看 Backlog（未进入任何 Sprint）。</summary>
    public bool? Backlog { get; set; }

    /// <summary>rank（默认）/ updated / created / priority。</summary>
    public string? Sort { get; set; }
}
