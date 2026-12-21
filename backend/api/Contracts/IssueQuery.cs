using JiraLite.Api.Models;

namespace JiraLite.Api.Contracts;

/// <summary>列表视图的筛选条件，全部来自查询字符串，未提供即不筛。</summary>
public sealed class IssueQuery
{
    public string? Search { get; set; }
    public IssueType? Type { get; set; }
    public IssuePriority? Priority { get; set; }
    public int? ColumnId { get; set; }
    public int? SprintId { get; set; }
    public int? AssigneeId { get; set; }

    /// <summary>只看未分配的问题。</summary>
    public bool? Unassigned { get; set; }

    /// <summary>只看 Backlog（未进入任何 Sprint）。</summary>
    public bool? Backlog { get; set; }

    /// <summary>rank（默认）/ updated / created / priority。</summary>
    public string? Sort { get; set; }
}
