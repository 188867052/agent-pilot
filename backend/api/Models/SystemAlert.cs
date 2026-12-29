namespace AgentPilot.Api.Models;

/// <summary>AP-296：系统告警事件（慢调用、失败率、日志丢弃、服务重启、数据库增长），支持确认。</summary>
public sealed class SystemAlert
{
    public const string StatusOpen = "open";
    public const string StatusAcknowledged = "acknowledged";

    public long Id { get; set; }
    public string Type { get; set; } = string.Empty;
    public string Severity { get; set; } = "warning";
    public string Title { get; set; } = string.Empty;
    public string Message { get; set; } = string.Empty;
    public string Status { get; set; } = StatusOpen;
    public DateTime CreatedAtUtc { get; set; }
    public DateTime? AcknowledgedAtUtc { get; set; }
    public string? AcknowledgedBy { get; set; }
}
