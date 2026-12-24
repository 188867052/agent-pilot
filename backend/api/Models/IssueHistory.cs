namespace AgentPilot.Api.Models;

/// <summary>
/// 问题字段变更历史：每次编辑 issue 时，把发生变化的字段各记一条。
/// 前端在详情页的「变更历史」页签中分页展示。
/// </summary>
public sealed class IssueHistory
{
    public int Id { get; set; }

    public int IssueId { get; set; }
    public Issue? Issue { get; set; }

    /// <summary>操作人（谁改的）。</summary>
    public int ActorId { get; set; }
    public User? Actor { get; set; }

    /// <summary>变更的字段名（如 title / status / assignee）。</summary>
    public required string Field { get; set; }

    /// <summary>字段中文显示名（如 标题 / 状态 / 负责人）。</summary>
    public required string FieldLabel { get; set; }

    /// <summary>旧值（可为空，表示原本为空）。</summary>
    public string? OldValue { get; set; }

    /// <summary>新值（可为空，表示被清空）。</summary>
    public string? NewValue { get; set; }

    public DateTime CreatedAtUtc { get; set; }
}
