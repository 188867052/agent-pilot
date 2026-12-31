using AgentPilot.Api.Models;

namespace AgentPilot.Api.Data;

/// <summary>AP-317：视图 [dbo].[vwProjectIssueStats] 的只读投影（每个项目一行）。</summary>
public sealed class ProjectIssueStatsRow
{
    public int ProjectId { get; set; }
    public int IssueCount { get; set; }
    public int OpenIssueCount { get; set; }
    public int TodoCount { get; set; }
    public int InProgressCount { get; set; }
    public int WaitingReplyCount { get; set; }
    public int PendingReleaseCount { get; set; }
    /// <summary>AP-363：正式环境测试中（待测试）的工单数。</summary>
    public int TestingCount { get; set; }
    public int DoneCount { get; set; }
    public int CloseCount { get; set; }
    public int MemberCount { get; set; }
}

/// <summary>AP-317：视图 [dbo].[vwIssueDashboardFacts] 的只读投影（预连接列类别）。</summary>
public sealed class IssueDashboardFactRow
{
    public int IssueId { get; set; }
    public int ProjectId { get; set; }
    public int ColumnId { get; set; }
    public ColumnCategory? ColumnCategory { get; set; }
    public IssueType Type { get; set; }
    public IssuePriority Priority { get; set; }
    public int? AssigneeId { get; set; }
    public int? SprintId { get; set; }
    public int StoryPoints { get; set; }
    public DateTime CreatedAtUtc { get; set; }
}
