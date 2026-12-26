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

    /// <summary>只看某一天（yyyy-MM-dd，按创建时间 UTC 日）新建的问题，供旧链接兼容。</summary>
    public string? CreatedDate { get; set; }

    /// <summary>AP-207：创建时间范围起点（yyyy-MM-dd，含当日，UTC 日）。AP-238：受 DateType 控制作用字段。</summary>
    public string? From { get; set; }

    /// <summary>AP-207：创建时间范围终点（yyyy-MM-dd，含当日，UTC 日）。AP-238：受 DateType 控制作用字段。</summary>
    public string? To { get; set; }

    /// <summary>AP-238：From / To 作用的时间字段，created（默认，创建时间）或 updated（更新时间）。</summary>
    public string? DateType { get; set; }

    /// <summary>只看未分配的问题。</summary>
    public bool? Unassigned { get; set; }

    /// <summary>只看 Backlog（未进入任何 Sprint）。</summary>
    public bool? Backlog { get; set; }

    /// <summary>rank（默认）/ updated / created / priority。</summary>
    public string? Sort { get; set; }
}
