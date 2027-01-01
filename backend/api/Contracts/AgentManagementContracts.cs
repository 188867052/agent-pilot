using System.ComponentModel.DataAnnotations;

namespace AgentPilot.Api.Contracts;

/// <summary>AP-211：Agent 当前状态、当前任务与处理时长。AP-364：AgentType 为项目角色（见 <see cref="AgentProjectRoles"/>）。</summary>
public sealed record AgentDto(
    long Id,
    string Name,
    string AgentType,
    string Status,
    string? CurrentIssueKey,
    string? CurrentTask,
    DateTime? WorkStartedAtUtc,
    long DurationSeconds,
    DateTime LastHeartbeatAtUtc,
    DateTime UpdatedAtUtc,
    int PendingCommands,
    string? DisplayName = null,
    string Prompt = "",
    bool UseRoleDefaultPrompt = false);

/// <summary>AP-211：登记（注册）一个 Agent。AP-364：AgentType 为项目角色（可选，非法值拒绝）。</summary>
public sealed record RegisterAgentRequest(
    [Required, MaxLength(120)] string Name,
    [MaxLength(40)] string? AgentType = null,
    [MaxLength(120)] string? DisplayName = null,
    [MaxLength(4000)] string? Prompt = null);

/// <summary>AP-211：Agent 心跳 / 状态上报（status、当前工单与任务可选）。AP-364：AgentType 为项目角色（可选，非法值拒绝）。</summary>
public sealed record HeartbeatRequest(
    [Required, MaxLength(120)] string Name,
    [MaxLength(40)] string? AgentType,
    [MaxLength(20)] string? Status,
    [MaxLength(32)] string? CurrentIssueKey,
    [MaxLength(500)] string? CurrentTask,
    DateTime? WorkStartedAtUtc,
    [MaxLength(120)] string? DisplayName = null,
    [MaxLength(4000)] string? Prompt = null);

/// <summary>AP-211：页面向 Agent 下发开始 / 结束 / 指令命令。</summary>
public sealed record CreateAgentCommandRequest(
    [Required, MaxLength(120)] string AgentName,
    [Required, MaxLength(20)] string CommandType,
    [MaxLength(1000)] string? Message);

/// <summary>AP-211：Agent 确认指令（领取 / 完成 / 失败与回执结果）。</summary>
public sealed record AckAgentCommandRequest(
    [MaxLength(20)] string? Status,
    [MaxLength(1000)] string? Result);

/// <summary>AP-211：一条 Agent 指令记录。</summary>
public sealed record AgentCommandDto(
    long Id,
    string AgentName,
    string CommandType,
    string? Message,
    string Status,
    int? CreatedByUserId,
    DateTime CreatedAtUtc,
    DateTime? ConsumedAtUtc,
    DateTime? CompletedAtUtc,
    string? Result);

/// <summary>AP-279：Agent 指令记录分页查询结果（关键词搜索 + 排序 + 分页）。</summary>
public sealed record AgentCommandPageDto(
    IReadOnlyList<AgentCommandDto> Items,
    int Total,
    int Page,
    int PageSize,
    int TotalPages);

/// <summary>AP-354：清理离线 Agent 的结果（清理数量与被清理的 Agent 名称）。</summary>
public sealed record PurgeOfflineAgentsResultDto(
    int Removed,
    IReadOnlyList<string> AgentNames);

/// <summary>AP-281：单个 Agent 的心跳检测结果（是否按每 5 分钟一次上报工作状态）。</summary>
public sealed record AgentHeartbeatCheckItemDto(
    long Id,
    string Name,
    string AgentType,
    string Status,
    string? CurrentIssueKey,
    string? CurrentTask,
    DateTime LastHeartbeatAtUtc,
    long SecondsSinceHeartbeat,
    DateTime NextHeartbeatDueAtUtc,
    bool HeartbeatOverdue,
    long OverdueSeconds);

/// <summary>AP-281：心跳检测接口返回（检测时间、心跳周期、在线/超时/停止数量与各 Agent 明细）。</summary>
public sealed record AgentHeartbeatCheckDto(
    DateTime CheckedAtUtc,
    int HeartbeatIntervalSeconds,
    int Total,
    int OnlineCount,
    int OverdueCount,
    int StoppedCount,
    IReadOnlyList<AgentHeartbeatCheckItemDto> Agents);

/// <summary>AP-282：活跃 Agent 列表项（MCP 设置页「活跃 Agent」面板：身份、心跳、当前工单/任务与处理时长）。</summary>
public sealed record ActiveAgentDto(
    long Id,
    string Name,
    string AgentType,
    string Status,
    string? CurrentIssueKey,
    string? CurrentIssueTitle,
    string? CurrentTask,
    DateTime? WorkStartedAtUtc,
    long DurationSeconds,
    DateTime LastHeartbeatAtUtc,
    long SecondsSinceHeartbeat,
    DateTime NextHeartbeatDueAtUtc,
    bool HeartbeatOverdue,
    long OverdueSeconds,
    int PendingCommands);

/// <summary>AP-282：活跃 Agent 列表（检测时间、心跳周期、数量汇总与明细，明细按活跃优先排序）。</summary>
public sealed record ActiveAgentListDto(
    DateTime CheckedAtUtc,
    int HeartbeatIntervalSeconds,
    int Total,
    int ActiveCount,
    int WorkingCount,
    int IdleCount,
    int OfflineCount,
    int StoppedCount,
    IReadOnlyList<ActiveAgentDto> Agents);

/// <summary>AP-384：Agent 配置（显示名称、项目角色、生效提示词、来源与实时状态），供页面与 Agent 自动获取工作指令。</summary>
public sealed record AgentConfigDto(
    long Id,
    string Name,
    string DisplayName,
    string AgentType,
    string Prompt,
    bool UseRoleDefaultPrompt,
    string? SourceAgentName,
    string Status,
    string? CurrentIssueKey,
    string? CurrentTask,
    DateTime LastHeartbeatAtUtc,
    int PendingCommands);

/// <summary>AP-384：项目角色的默认提示词。</summary>
public sealed record AgentRolePromptDto(
    string Role,
    string Prompt,
    DateTime UpdatedAtUtc);

/// <summary>AP-384：配置新增 Agent（可按已有 Agent 复制 displayName/role/prompt）。</summary>
public sealed record CreateAgentRequest(
    [Required, MaxLength(120)] string Name,
    [MaxLength(120)] string? DisplayName = null,
    [MaxLength(40)] string? AgentType = null,
    [MaxLength(4000)] string? Prompt = null,
    [MaxLength(120)] string? CopyFrom = null);

/// <summary>AP-384：修改 Agent 的显示名称、项目角色与提示词；UseRoleDefaultPrompt=true 时清空专属提示词并继承角色默认提示词。</summary>
public sealed record UpdateAgentRequest(
    [MaxLength(120)] string? DisplayName = null,
    [MaxLength(40)] string? AgentType = null,
    [MaxLength(4000)] string? Prompt = null,
    bool? UseRoleDefaultPrompt = null);

/// <summary>AP-384：保存某个项目角色的默认提示词。</summary>
public sealed record SaveAgentRolePromptRequest(
    [Required, MaxLength(40)] string Role,
    [MaxLength(4000)] string Prompt);
