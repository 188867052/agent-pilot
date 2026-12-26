namespace AgentPilot.Api.Contracts;

/// <summary>One sampling point used by the admin dashboard sparklines.</summary>
public sealed record MetricSample(
    DateTimeOffset AtUtc,
    double CpuPercent,
    double MemoryPercent,
    double ReceiveBytesPerSecond,
    double SendBytesPerSecond);

/// <summary>Host CPU usage and the API process share.</summary>
public sealed record CpuMetrics(
    double UsagePercent,
    double ProcessUsagePercent,
    int ProcessorCount,
    string Source);

/// <summary>Host physical memory and the API process working set.</summary>
public sealed record MemoryMetrics(
    long TotalBytes,
    long UsedBytes,
    long AvailableBytes,
    double UsagePercent,
    long ProcessWorkingSetBytes);

/// <summary>Aggregate network throughput since boot plus current per-second rates.</summary>
public sealed record NetworkMetrics(
    double ReceiveBytesPerSecond,
    double SendBytesPerSecond,
    long TotalReceivedBytes,
    long TotalSentBytes,
    IReadOnlyList<NetworkInterfaceStat> Interfaces);

/// <summary>Cumulative counters for one non-loopback network interface.</summary>
public sealed record NetworkInterfaceStat(string Name, long ReceivedBytes, long SentBytes);

/// <summary>SQL Server database file sizes and disk capacity of the volume holding them.</summary>
public sealed record DatabaseMetrics(
    string Provider,
    string Path,
    long FileSizeBytes,
    long WalSizeBytes,
    long ShmSizeBytes,
    long TotalSizeBytes,
    DateTimeOffset? LastModifiedUtc,
    long DiskTotalBytes,
    long DiskFreeBytes);

/// <summary>Capacity and usage of one mounted disk volume (system disk, data disk, ...).</summary>
public sealed record DiskVolumeMetrics(
    string MountPoint,
    string Device,
    string FileSystem,
    string Role,
    long TotalBytes,
    long UsedBytes,
    long FreeBytes,
    double UsagePercent);

/// <summary>Memory footprint of one OS process, used to spot the top consumers.</summary>
public sealed record ProcessMemoryStat(
    int Pid,
    string Name,
    long WorkingSetBytes,
    long PrivateBytes,
    int Threads);

/// <summary>Thread and heap counters of the API process itself.</summary>
public sealed record SelfProcessMetrics(
    int Pid,
    string Name,
    long WorkingSetBytes,
    long PrivateBytes,
    int Threads,
    long ManagedHeapBytes);

/// <summary>Full system status returned to the admin monitoring page.</summary>
public sealed record SystemStatusResponse(
    DateTimeOffset CollectedAtUtc,
    string Platform,
    string OsDescription,
    double UptimeSeconds,
    int SampleIntervalSeconds,
    CpuMetrics Cpu,
    MemoryMetrics Memory,
    NetworkMetrics Network,
    DatabaseMetrics Database,
    IReadOnlyList<DiskVolumeMetrics> Disks,
    SelfProcessMetrics SelfProcess,
    IReadOnlyList<ProcessMemoryStat> TopProcesses,
    IReadOnlyList<MetricSample> History);
