namespace AgentPilot.Api.Models;

/// <summary>
/// AP-346：后端存储过程 / 视图执行耗时样本。
/// 独立于 ApiLogs，避免污染现有 API 性能页面；参数只落库，不在页面展示。
/// </summary>
public sealed class DatabaseObjectExecutionLog
{
    public long Id { get; set; }
    public DateTimeOffset ExecutedAtUtc { get; set; }
    public long ExecutedAtUnixMs { get; set; }
    public required string ObjectType { get; set; }
    public required string ObjectName { get; set; }
    public long DurationMs { get; set; }
    public bool Succeeded { get; set; }
    public string? Operation { get; set; }
    public string? ErrorMessage { get; set; }
    public string? ParametersJson { get; set; }
}
