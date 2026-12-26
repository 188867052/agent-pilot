namespace AgentPilot.Api.Models;

/// <summary>AP-219：Release 发布日志（记录各项目发布包的包大小与发布起止时间）。</summary>
public sealed class ReleaseLog
{
    public long Id { get; set; }

    public required string ProjectName { get; set; }

    /// <summary>发布编号（如 20261226T025944Z），可选。</summary>
    public string? ReleaseId { get; set; }

    /// <summary>发布包大小（字节）。</summary>
    public long PackageSizeBytes { get; set; }

    public DateTime StartedAtUtc { get; set; }

    public DateTime FinishedAtUtc { get; set; }

    public int? ReportedByUserId { get; set; }

    public DateTime CreatedAtUtc { get; set; }
}
