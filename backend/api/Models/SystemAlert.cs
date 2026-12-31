namespace AgentPilot.Api.Models;

/// <summary>AP-296：系统告警事件（慢调用、失败率、日志丢弃、服务重启、数据库增长），支持确认。AP-347 增加合并与自动恢复状态。</summary>
public sealed class SystemAlert
{
    public const string StatusOpen = "open";
    public const string StatusAcknowledged = "acknowledged";
    /// <summary>AP-347：告警条件已消失，系统自动收敛（不需要人工确认）。</summary>
    public const string StatusResolved = "resolved";

    public long Id { get; set; }
    public string Type { get; set; } = string.Empty;
    public string Severity { get; set; } = "warning";
    public string Title { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string Status { get; set; } = StatusOpen;
    public DateTime CreatedAtUtc { get; set; }
    public DateTime? AcknowledgedAtUtc { get; set; }
    public string? AcknowledgedBy { get; set; }
    /// <summary>AP-347：同一告警未处理期间条件持续命中时累加的发生次数。</summary>
    public int OccurrenceCount { get; set; } = 1;
    /// <summary>AP-347：最近一次条件命中的时间（未合并过的历史数据为 NULL，按 CreatedAtUtc 处理）。</summary>
    public DateTime? LastOccurredAtUtc { get; set; }
    /// <summary>AP-347：自动恢复时间。</summary>
    public DateTime? ResolvedAtUtc { get; set; }
}
