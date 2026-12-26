using System.ComponentModel.DataAnnotations;

namespace AgentPilot.Api.Contracts;

/// <summary>AP-220：单条 Agent 处理日志。</summary>
public sealed record AgentActivityLogDto(
    long Id,
    string ProjectName,
    string AgentName,
    string? IssueKey,
    DateTime ProcessedAtUtc,
    DateTime StartedAtUtc,
    DateTime FinishedAtUtc,
    string? Summary,
    DateTime CreatedAtUtc);

/// <summary>AP-220：登记一条 Agent 处理日志。</summary>
public sealed record CreateAgentActivityLogRequest(
    [Required, MaxLength(120)] string ProjectName,
    [MaxLength(120)] string? AgentName,
    [MaxLength(32)] string? IssueKey,
    DateTime StartedAtUtc,
    DateTime FinishedAtUtc,
    [MaxLength(1000)] string? Summary);

/// <summary>AP-220：Agent 处理日志分页查询结果。</summary>
public sealed record AgentActivityLogPageDto(
    IReadOnlyList<AgentActivityLogDto> Items,
    int Total,
    int Page,
    int PageSize,
    int TotalPages);
