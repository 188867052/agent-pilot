namespace AgentPilot.Api.Models;

/// <summary>API 请求耗时样本，用于全局设置页的响应速度统计。</summary>
public sealed class ApiLog
{
    public long Id { get; set; }
    public DateTimeOffset RequestedAtUtc { get; set; }
    public long RequestedAtUnixMs { get; set; }
    public required string Method { get; set; }
    public required string Path { get; set; }
    public string? QueryString { get; set; }
    public string? RouteTemplate { get; set; }
    public int StatusCode { get; set; }
    public long DurationMs { get; set; }
    public bool Succeeded { get; set; }
}
