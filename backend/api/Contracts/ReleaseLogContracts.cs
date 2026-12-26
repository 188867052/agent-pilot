using System.ComponentModel.DataAnnotations;

namespace AgentPilot.Api.Contracts;

/// <summary>AP-219：单条 Release 发布日志。</summary>
public sealed record ReleaseLogDto(
    long Id,
    string ProjectName,
    string? ReleaseId,
    long PackageSizeBytes,
    DateTime StartedAtUtc,
    DateTime FinishedAtUtc,
    DateTime CreatedAtUtc);

/// <summary>AP-219：登记一条 Release 发布记录。</summary>
public sealed record CreateReleaseLogRequest(
    [Required, MaxLength(120)] string ProjectName,
    [MaxLength(64)] string? ReleaseId,
    long PackageSizeBytes,
    DateTime StartedAtUtc,
    DateTime FinishedAtUtc);

/// <summary>AP-219：Release 日志分页查询结果。</summary>
public sealed record ReleaseLogPageDto(
    IReadOnlyList<ReleaseLogDto> Items,
    int Total,
    int Page,
    int PageSize,
    int TotalPages);
