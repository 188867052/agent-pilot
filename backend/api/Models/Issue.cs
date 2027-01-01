namespace AgentPilot.Api.Models;

public sealed class Issue
{
    public int Id { get; set; }

    public int ProjectId { get; set; }
    public Project? Project { get; set; }

    /// <summary>项目内递增序号，对外展示为 ProjectKey-Number。</summary>
    public int Number { get; set; }

    public required string Title { get; set; }
    public string? Description { get; set; }
    public IssueType Type { get; set; }
    public IssuePriority Priority { get; set; }

    public int ColumnId { get; set; }
    public BoardColumn? Column { get; set; }

    public int? SprintId { get; set; }
    public Sprint? Sprint { get; set; }

    public int? AssigneeId { get; set; }
    public User? Assignee { get; set; }

    public int ReporterId { get; set; }
    public User? Reporter { get; set; }

    /// <summary>列内排序值，越小越靠前；拖拽时取相邻两条的中点。</summary>
    public double Rank { get; set; }

    public int? StoryPoints { get; set; }
    public DateTime? DueDate { get; set; }

    /// <summary>是否自动部署并合并代码；默认开启。</summary>
    public bool AutoExecute { get; set; } = true;

    /// <summary>AP-326：hotfix 工单合并后直接单发部署，不等待批次发布队列。</summary>
    public bool IsHotfix { get; set; }

    /// <summary>AP-345：工单自己的需求/总结文档链接，可在工单详情页直接编辑。</summary>
    public string? DocumentationUrl { get; set; }

    /// <summary>AP-345：工单自己的需求文档正文，默认为空，可在工单详情页 inline edit。</summary>
    public string? RequirementDocument { get; set; }

    public DateTime CreatedAtUtc { get; set; }
    public DateTime UpdatedAtUtc { get; set; }

    /// <summary>进入“完成”类别列的首次时间。</summary>
    public DateTime? CompletedAtUtc { get; set; }

    public List<Comment> Comments { get; set; } = [];
    public List<Attachment> Attachments { get; set; } = [];
    public List<IssueHistory> Histories { get; set; } = [];
}
