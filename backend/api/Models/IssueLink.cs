namespace AgentPilot.Api.Models;

/// <summary>
/// AP-227：问题之间的「相关工单」关系。Related 采用对称存储：A 关联 B 时同时写入 A→B 与 B→A，
/// 这样详情页只查 IssueId = 当前问题 即可，删除任意一端也成对移除。
/// AP-360：Dependency（依赖）改为单向存储，仅写一行「依赖方 → 被依赖方」（IssueId = 依赖方，
/// RelatedIssueId = 被依赖方）；查询时按方向分别返回「本工单依赖谁」与「谁依赖本工单」。
/// </summary>
public sealed class IssueLink
{
    public int Id { get; set; }

    public int IssueId { get; set; }
    public Issue? Issue { get; set; }

    public int RelatedIssueId { get; set; }
    public Issue? RelatedIssue { get; set; }

    /// <summary>AP-321：关联类型（Related / Dependency「依赖」）。</summary>
    public string LinkType { get; set; } = "Related";

    public int CreatedById { get; set; }
    public User? CreatedBy { get; set; }

    public DateTime CreatedAtUtc { get; set; }
}
