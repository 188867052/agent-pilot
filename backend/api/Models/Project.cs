namespace AgentPilot.Api.Models;

public sealed class Project
{
    public int Id { get; set; }

    /// <summary>项目标识，问题 Key 的前缀，例如 DEMO-12。</summary>
    public required string Key { get; set; }

    public required string Name { get; set; }
    public string? Description { get; set; }

    /// <summary>AP-345：项目文档链接，issue 描述上方展示。</summary>
    public string? DocumentationUrl { get; set; }

    public int? LeadUserId { get; set; }
    public User? Lead { get; set; }

    /// <summary>AP-75: 是否允许 agent 自动 merge 代码并部署（默认开启）。</summary>
    public bool AutoMergeAndDeploy { get; set; } = true;

    /// <summary>AP-264: 项目默认 release 环境（如「生产环境」「测试环境」），供 release 工单与发布默认使用；NULL 表示未设置。</summary>
    public string? DefaultReleaseEnvironment { get; set; }

    /// <summary>AP-64: 首页项目卡片拖拽排序后持久化的顺序。</summary>
    public int SortOrder { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    public List<ProjectMember> Members { get; set; } = [];
    public List<BoardColumn> Columns { get; set; } = [];
    public List<Issue> Issues { get; set; } = [];
    public List<Sprint> Sprints { get; set; } = [];
}
