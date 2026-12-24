namespace AgentPilot.Api.Models;

public sealed class Project
{
    public int Id { get; set; }

    /// <summary>项目标识，问题 Key 的前缀，例如 DEMO-12。</summary>
    public required string Key { get; set; }

    public required string Name { get; set; }
    public string? Description { get; set; }

    public int? LeadUserId { get; set; }
    public User? Lead { get; set; }

    /// <summary>AP-75: 是否允许 agent 自动 merge 代码并部署（默认开启）。</summary>
    public bool AutoMergeAndDeploy { get; set; } = true;

    /// <summary>AP-64: 首页项目卡片拖拽排序后持久化的顺序。</summary>
    public int SortOrder { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    public List<ProjectMember> Members { get; set; } = [];
    public List<BoardColumn> Columns { get; set; } = [];
    public List<Issue> Issues { get; set; } = [];
    public List<Sprint> Sprints { get; set; } = [];
}
