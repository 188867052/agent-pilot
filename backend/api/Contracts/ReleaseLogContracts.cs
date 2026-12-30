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
    DateTime CreatedAtUtc,
    long? UnavailableMs = null,
    // AP-266：发布环境与对应的 release 工单编号。
    string? Environment = null,
    string? ReleaseTicketKey = null);

/// <summary>AP-219：登记一条 Release 发布记录。</summary>
/// <param name="UnavailableMs">AP-254：网站不可用时间（毫秒，可选；发布重启到健康检查通过的实测停机时长）。</param>
/// <param name="Environment">AP-266：发布环境（可选；缺省时回落到项目级「默认 release 环境」）。</param>
/// <param name="ReleaseTicketKey">AP-266：对应的 release 工单编号（可选，如 AP-123）。</param>
public sealed record CreateReleaseLogRequest(
    [Required, MaxLength(120)] string ProjectName,
    [MaxLength(64)] string? ReleaseId,
    long PackageSizeBytes,
    DateTime StartedAtUtc,
    DateTime FinishedAtUtc,
    long? UnavailableMs = null,
    [MaxLength(64)] string? Environment = null,
    [MaxLength(64)] string? ReleaseTicketKey = null);

/// <summary>AP-319：回填/修改已登记 Release 日志对应的 Release 工单编号（支持传 null 清空）。</summary>
public sealed record UpdateReleaseLogTicketRequest([MaxLength(64)] string? ReleaseTicketKey);

/// <summary>AP-219：Release 日志分页查询结果。</summary>
public sealed record ReleaseLogPageDto(
    IReadOnlyList<ReleaseLogDto> Items,
    int Total,
    int Page,
    int PageSize,
    int TotalPages);
