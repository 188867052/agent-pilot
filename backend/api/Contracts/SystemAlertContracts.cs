namespace AgentPilot.Api.Contracts;

/// <summary>AP-296：系统告警条目。AP-347 追加合并次数、最近发生时间与自动恢复时间。</summary>
public sealed record SystemAlertDto(
    long Id,
    string Type,
    string Severity,
    string Title,
    string Message,
    string Status,
    DateTime CreatedAtUtc,
    DateTime? AcknowledgedAtUtc,
    string? AcknowledgedBy,
    int OccurrenceCount = 1,
    DateTime? LastOccurredAtUtc = null,
    DateTime? ResolvedAtUtc = null);

/// <summary>AP-296：系统告警列表（含未确认数量）。</summary>
public sealed record SystemAlertPageResponse(
    IReadOnlyList<SystemAlertDto> Items,
    long Total,
    int Page,
    int PageSize,
    int TotalPages,
    long OpenCount,
    DateTime? LastEvaluatedAtUtc);
