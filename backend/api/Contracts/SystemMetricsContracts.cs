namespace AgentPilot.Api.Contracts;

/// <summary>AP-214：系统监控指标快照。</summary>
public sealed record SystemMetricsDto(
    string HostName,
    string OsDescription,
    string FrameworkDescription,
    DateTimeOffset StartedAtUtc,
    double UptimeSeconds,
    double ProcessCpuPercent,
    long WorkingSetBytes,
    long PrivateMemoryBytes,
    long SystemTotalMemoryBytes,
    long SystemAvailableMemoryBytes,
    double MemoryUsagePercent,
    IReadOnlyList<DiskUsageDto> Disks,
    string DatabaseName,
    bool DatabaseHealthy,
    DateTimeOffset CollectedAtUtc);

public sealed record DiskUsageDto(
    string Name,
    long TotalBytes,
    long FreeBytes,
    double UsedPercent);
