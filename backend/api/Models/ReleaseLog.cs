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

    /// <summary>AP-254：网站不可用时间（毫秒）——发布重启服务到健康检查通过的实测停机时长；历史记录为 NULL。</summary>
    public long? UnavailableMs { get; set; }

    /// <summary>AP-266：发布环境（如「生产环境」「测试环境」）；未显式传入时取项目默认 release 环境，历史记录为 NULL。</summary>
    public string? Environment { get; set; }

    /// <summary>AP-266：对应的 release 工单编号（如 AP-123，可为空）；用于从发布记录跳转到对应 release ticket。</summary>
    public string? ReleaseTicketKey { get; set; }

    public int? ReportedByUserId { get; set; }

    public DateTime CreatedAtUtc { get; set; }
}
