namespace AgentPilot.Api.Models;

/// <summary>AP-211：受管 Agent 的实时状态（状态、当前处理任务、处理开始时间与最后心跳）。</summary>
public sealed class Agent
{
    public long Id { get; set; }

    /// <summary>Agent 唯一名称（如 Work Buddy / 千问Go-3号）。</summary>
    public required string Name { get; set; }

    /// <summary>AP-364：Agent 的项目角色（白名单见 <see cref="AgentProjectRoles"/>：架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent），沿用 AgentType 列存储。</summary>
    public string AgentType { get; set; } = AgentProjectRoles.Default;

    /// <summary>AP-384：Agent 显示名称（页面展示用，缺省回退到 Name）。</summary>
    public string? DisplayName { get; set; }

    /// <summary>AP-384：Agent 专属提示词；为空时自动继承角色默认提示词。</summary>
    public string? Prompt { get; set; }

    /// <summary>AP-384：复制新增时的来源 Agent Id。</summary>
    public long? SourceAgentId { get; set; }

    /// <summary>最近一次上报的状态：idle / working / stopped；离线由心跳时间在查询时计算。</summary>
    public string Status { get; set; } = "idle";

    /// <summary>当前处理的工单编号（如 AP-211），可选。</summary>
    public string? CurrentIssueKey { get; set; }

    /// <summary>当前任务描述，可选。</summary>
    public string? CurrentTask { get; set; }

    /// <summary>当前任务开始处理时间，用于计算处理时长。</summary>
    public DateTime? WorkStartedAtUtc { get; set; }

    /// <summary>最近一次心跳 / 状态上报时间。</summary>
    public DateTime LastHeartbeatAtUtc { get; set; }

    public int? RegisteredByUserId { get; set; }

    public DateTime CreatedAtUtc { get; set; }

    public DateTime UpdatedAtUtc { get; set; }
}
