using System.Diagnostics;
using System.Globalization;
using System.Net.NetworkInformation;
using System.Runtime.InteropServices;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Monitoring;

/// <summary>
/// Samples host CPU, memory and network counters on a fixed interval and keeps a short
/// in-memory history. Linux reads /proc, Windows uses kernel32 and network interface
/// statistics; unsupported platforms degrade gracefully instead of failing the API.
/// </summary>
public sealed class SystemMetricsService : BackgroundService
{
    public const int SampleIntervalSeconds = 2;
    private const int MaxSamples = 60;

    /// <summary>AP-253：数据库只保留最近 24 小时采样，超过 5 分钟清理一次过期行。</summary>
    private static readonly TimeSpan SampleRetention = TimeSpan.FromHours(24);
    private static readonly TimeSpan PruneInterval = TimeSpan.FromMinutes(5);

    private readonly object _gate = new();
    private readonly List<MetricSample> _history = [];
    private readonly IConfiguration _configuration;
    private readonly ILogger<SystemMetricsService> _logger;
    private readonly IServiceScopeFactory? _scopeFactory;
    private readonly Process _process = Process.GetCurrentProcess();
    private readonly DateTimeOffset _startedAt = DateTimeOffset.UtcNow;

    private CpuCounters? _previousCpu;
    private TimeSpan? _previousProcessCpu;
    private NetworkCounters? _previousNetwork;
    private DateTimeOffset _previousSampleAt;
    private MetricsSnapshot _snapshot;

    public SystemMetricsService(
        IConfiguration configuration,
        ILogger<SystemMetricsService> logger,
        IServiceScopeFactory? scopeFactory = null)
    {
        _configuration = configuration;
        _logger = logger;
        _scopeFactory = scopeFactory;
        _snapshot = new MetricsSnapshot(
            _startedAt,
            new CpuMetrics(0, 0, Environment.ProcessorCount, ResolveCpuSource()),
            new MemoryMetrics(0, 0, 0, 0, 0),
            new NetworkMetrics(0, 0, 0, 0, []),
            [],
            []);
    }

    public override void Dispose()
    {
        _process.Dispose();
        base.Dispose();
    }

    public MetricsSnapshot GetSnapshot()
    {
        // 首屏请求早于后台服务第一次采样时，先同步采一次，避免返回全 0 的初始快照。
        if (_snapshot.CollectedAtUtc == _startedAt)
        {
            try { Sample(); }
            catch (Exception exception) { _logger.LogDebug(exception, "首次系统指标采样失败；返回初始快照。"); }
        }
        lock (_gate)
        {
            return _snapshot with { History = _history.ToArray() };
        }
    }

    public double UptimeSeconds => (DateTimeOffset.UtcNow - _startedAt).TotalSeconds;

    /// <summary>Resolves the SQL Server instance and database file sizes from sys.master_files.</summary>
    public DatabaseMetrics BuildDatabaseMetrics(string provider, AppDbContext db)
    {
        var dataSource = string.Empty;
        try
        {
            dataSource = db.Database.GetDbConnection().DataSource ?? string.Empty;
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "Unable to read database connection data source.");
        }

        var path = dataSource;
        long fileSize = 0;
        long walSize = 0;
        const long shmSize = 0;
        DateTimeOffset? lastModifiedUtc = null;

        try
        {
            var connectionString = _configuration.GetConnectionString("Default");
            if (!string.IsNullOrWhiteSpace(connectionString))
            {
                using var connection = new SqlConnection(connectionString);
                connection.Open();
                using var command = connection.CreateCommand();
                command.CommandText = """
                    SELECT [type_desc], CAST([size] AS bigint) * 8192 AS [bytes],
                           [physical_name]
                    FROM sys.master_files
                    WHERE [database_id] = DB_ID()
                    """;
                using var reader = command.ExecuteReader();
                var primaryPath = string.Empty;
                while (reader.Read())
                {
                    var type = reader.GetString(0);
                    var bytes = reader.GetInt64(1);
                    var physical = reader.GetString(2);
                    if (type.Equals("ROWS", StringComparison.OrdinalIgnoreCase))
                    {
                        fileSize += bytes;
                        if (string.IsNullOrEmpty(primaryPath)) primaryPath = physical;
                    }
                    else if (type.Equals("LOG", StringComparison.OrdinalIgnoreCase))
                    {
                        walSize += bytes;
                        if (string.IsNullOrEmpty(primaryPath)) primaryPath = physical;
                    }
                }
                if (!string.IsNullOrEmpty(primaryPath))
                {
                    path = primaryPath;
                    try
                    {
                        lastModifiedUtc = new FileInfo(primaryPath).LastWriteTimeUtc;
                    }
                    catch (Exception exception)
                    {
                        _logger.LogDebug(exception, "Unable to read database file timestamp.");
                    }
                }
            }
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "Unable to read SQL Server database file sizes.");
        }

        long diskTotal = 0;
        long diskFree = 0;
        try
        {
            var root = Path.GetPathRoot(path);
            if (!string.IsNullOrEmpty(root))
            {
                var drive = new DriveInfo(root);
                if (drive.IsReady)
                {
                    diskTotal = drive.TotalSize;
                    diskFree = drive.AvailableFreeSpace;
                }
            }
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "Unable to read disk capacity.");
        }

        return new DatabaseMetrics(
            provider,
            path,
            fileSize,
            walSize,
            shmSize,
            fileSize + walSize + shmSize,
            lastModifiedUtc,
            diskTotal,
            diskFree);
    }


    /// <summary>
    /// 采集所有真实磁盘卷（系统盘 / 数据盘）的容量与使用率。
    /// Linux 读取 /proc/self/mounts 获取挂载点与设备，再通过 DriveInfo 取容量；
    /// Windows 枚举固定磁盘驱动器。单个卷读取失败不影响其它卷。
    /// </summary>
    public IReadOnlyList<DiskVolumeMetrics> BuildDiskMetrics()
    {
        var results = new List<DiskVolumeMetrics>();
        try
        {
            if (OperatingSystem.IsLinux())
                CollectLinuxDiskMetrics(results);
            else
                CollectDriveInfoDiskMetrics(results);
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "Unable to read disk capacities.");
        }

        return results
            .OrderByDescending(item => item.Role == "system")
            .ThenBy(item => item.MountPoint, StringComparer.Ordinal)
            .ToArray();
    }

    private void CollectLinuxDiskMetrics(List<DiskVolumeMetrics> results)
    {
        var mountsPath = File.Exists("/proc/self/mounts") ? "/proc/self/mounts" : "/proc/mounts";
        if (!File.Exists(mountsPath))
            return;

        // 伪文件系统与容器/镜像挂载不是真实磁盘，不计入磁盘容量。
        var ignoredFileSystems = new HashSet<string>(StringComparer.OrdinalIgnoreCase)
        {
            "proc", "sysfs", "devtmpfs", "devpts", "tmpfs", "ramfs", "cgroup", "cgroup2",
            "pstore", "securityfs", "debugfs", "tracefs", "configfs", "fusectl", "mqueue",
            "hugetlbfs", "binfmt_misc", "autofs", "rpc_pipefs", "nsfs", "overlay", "aufs",
            "squashfs", "efivarfs", "fuse.portal", "fuse.gvfsd-fuse", "fuse.lxcfs"
        };

        var drives = new Dictionary<string, DriveInfo>(StringComparer.Ordinal);
        try
        {
            foreach (var drive in DriveInfo.GetDrives())
            {
                var mount = NormalizeMountPoint(drive.RootDirectory.FullName);
                if (mount.Length > 0)
                    drives[mount] = drive;
            }
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "Unable to enumerate drives.");
        }

        var seenDevices = new HashSet<string>(StringComparer.Ordinal);
        foreach (var line in File.ReadLines(mountsPath))
        {
            var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 3)
                continue;
            var device = UnescapeMountField(parts[0]);
            var mountPoint = NormalizeMountPoint(UnescapeMountField(parts[1]));
            var fileSystem = parts[2];

            if (!device.StartsWith("/dev/", StringComparison.Ordinal)
                || device.StartsWith("/dev/loop", StringComparison.Ordinal)
                || ignoredFileSystems.Contains(fileSystem)
                || mountPoint.Length == 0
                || mountPoint.StartsWith("/snap/", StringComparison.Ordinal))
                continue;
            // 同一设备多次挂载（bind mount 等）只统计一次，取最先出现的挂载点。
            if (!seenDevices.Add(device))
                continue;

            try
            {
                if (!drives.TryGetValue(mountPoint, out var drive) || !drive.IsReady)
                    drive = new DriveInfo(mountPoint);
                if (!drive.IsReady || drive.TotalSize <= 0)
                    continue;

                var total = drive.TotalSize;
                var free = Math.Clamp(drive.AvailableFreeSpace, 0, total);
                var used = total - free;
                var role = mountPoint == "/" ? "system" : "data";
                results.Add(new DiskVolumeMetrics(
                    mountPoint,
                    device,
                    fileSystem,
                    role,
                    total,
                    used,
                    free,
                    Round(Percentage(Ratio(used, total)))));
            }
            catch (Exception exception)
            {
                _logger.LogDebug(exception, "Unable to read disk capacity for {MountPoint}.", mountPoint);
            }
        }
    }

    private static void CollectDriveInfoDiskMetrics(List<DiskVolumeMetrics> results)
    {
        var systemRoot = NormalizeMountPoint(Path.GetPathRoot(Environment.SystemDirectory) ?? string.Empty);
        foreach (var drive in DriveInfo.GetDrives())
        {
            try
            {
                if (!drive.IsReady || drive.DriveType != DriveType.Fixed || drive.TotalSize <= 0)
                    continue;
                var mountPoint = NormalizeMountPoint(drive.RootDirectory.FullName);
                var total = drive.TotalSize;
                var free = Math.Clamp(drive.AvailableFreeSpace, 0, total);
                var used = total - free;
                var role = string.Equals(mountPoint, systemRoot, StringComparison.OrdinalIgnoreCase) ? "system" : "data";
                var fileSystem = string.Empty;
                try { fileSystem = drive.DriveFormat; } catch (Exception) { /* 部分卷不提供文件系统名。 */ }
                results.Add(new DiskVolumeMetrics(
                    mountPoint,
                    drive.Name.TrimEnd(Path.DirectorySeparatorChar),
                    fileSystem,
                    role,
                    total,
                    used,
                    free,
                    Round(Percentage(Ratio(used, total)))));
            }
            catch (Exception)
            {
                // 单个卷不可读时跳过。
            }
        }
    }

    private static string NormalizeMountPoint(string path)
    {
        if (string.IsNullOrWhiteSpace(path))
            return string.Empty;
        var normalized = path.Replace('\\', '/');
        if (normalized.Length > 1)
            normalized = normalized.TrimEnd('/');
        if (normalized.Length == 0)
            normalized = "/";
        return normalized;
    }

    private static string UnescapeMountField(string value) =>
        value.Replace("\\040", " ", StringComparison.Ordinal)
            .Replace("\\011", "\t", StringComparison.Ordinal)
            .Replace("\\012", "\n", StringComparison.Ordinal)
            .Replace("\\134", "\\", StringComparison.Ordinal);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        // AP-253：启动时先从数据库恢复最近 60 个采样点，重启后历史曲线不再清空。
        await LoadHistoryAsync(stoppingToken);
        Sample();
        var lastPruneAt = DateTimeOffset.UtcNow;
        using var timer = new PeriodicTimer(TimeSpan.FromSeconds(SampleIntervalSeconds));
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                try
                {
                    Sample();
                }
                catch (Exception exception)
                {
                    _logger.LogDebug(exception, "System metrics sampling failed; keeping previous snapshot.");
                }
                try
                {
                    await PersistLatestSampleAsync(stoppingToken);
                    if (DateTimeOffset.UtcNow - lastPruneAt >= PruneInterval)
                    {
                        await PruneExpiredSamplesAsync(stoppingToken);
                        lastPruneAt = DateTimeOffset.UtcNow;
                    }
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    // 数据库短暂不可用时仅记录调试日志，采样与内存历史继续工作。
                    _logger.LogDebug(exception, "System metrics persistence failed; keeping in-memory history only.");
                }
            }
        }
        catch (OperationCanceledException)
        {
            // Normal shutdown.
        }
    }

    /// <summary>AP-253：从数据库读取最近 MaxSamples 个采样点填充内存历史（失败时保持空历史）。</summary>
    private async Task LoadHistoryAsync(CancellationToken cancellationToken)
    {
        if (_scopeFactory is null) return;
        try
        {
            await using var scope = _scopeFactory.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var rows = await db.SystemMetricSamples.AsNoTracking()
                .OrderByDescending(row => row.CollectedAtUtc)
                .ThenByDescending(row => row.Id)
                .Take(MaxSamples)
                .ToListAsync(cancellationToken);
            rows.Reverse();
            lock (_gate)
            {
                _history.Clear();
                foreach (var row in rows)
                {
                    _history.Add(new MetricSample(
                        new DateTimeOffset(DateTime.SpecifyKind(row.CollectedAtUtc, DateTimeKind.Utc)),
                        row.CpuPercent,
                        row.MemoryPercent,
                        row.ReceiveBytesPerSecond,
                        row.SendBytesPerSecond));
                }
            }
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            _logger.LogDebug(exception, "Unable to load system metric history from database.");
        }
    }

    /// <summary>AP-253：把最新一个采样点写入数据库。</summary>
    private async Task PersistLatestSampleAsync(CancellationToken cancellationToken)
    {
        if (_scopeFactory is null) return;
        MetricSample? latest;
        lock (_gate)
        {
            latest = _history.Count > 0 ? _history[^1] : null;
        }
        if (latest is null) return;

        await using var scope = _scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        db.SystemMetricSamples.Add(new Models.SystemMetricSample
        {
            CollectedAtUtc = latest.AtUtc.UtcDateTime,
            CpuPercent = latest.CpuPercent,
            MemoryPercent = latest.MemoryPercent,
            ReceiveBytesPerSecond = latest.ReceiveBytesPerSecond,
            SendBytesPerSecond = latest.SendBytesPerSecond,
        });
        await db.SaveChangesAsync(cancellationToken);
    }

    /// <summary>AP-253：清理超过保留期的历史采样行，避免表无限增长。</summary>
    private async Task PruneExpiredSamplesAsync(CancellationToken cancellationToken)
    {
        if (_scopeFactory is null) return;
        var cutoff = DateTime.UtcNow - SampleRetention;
        await using var scope = _scopeFactory.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
        await db.SystemMetricSamples
            .Where(row => row.CollectedAtUtc < cutoff)
            .ExecuteDeleteAsync(cancellationToken);
    }

    private void Sample()
    {
        _process.Refresh();
        var now = DateTimeOffset.UtcNow;
        var elapsedSeconds = _previousSampleAt == default
            ? SampleIntervalSeconds
            : Math.Max(0.001, (now - _previousSampleAt).TotalSeconds);

        var cpuCounters = ReadCpuCounters();
        var processCpu = _process.TotalProcessorTime;
        var memory = ReadMemory();
        var network = ReadNetwork();

        double cpuPercent = 0;
        if (_previousCpu is not null && cpuCounters is not null)
            cpuPercent = Percentage(1 - Ratio(cpuCounters.Idle - _previousCpu.Idle, cpuCounters.Total - _previousCpu.Total));

        double processCpuPercent = 0;
        if (_previousProcessCpu is not null)
        {
            var delta = (processCpu - _previousProcessCpu.Value).TotalSeconds;
            processCpuPercent = Percentage(Math.Max(0, delta / elapsedSeconds) / Math.Max(1, Environment.ProcessorCount));
        }

        double receiveRate = 0;
        double sendRate = 0;
        if (_previousNetwork is not null && network.Counters is not null)
        {
            receiveRate = Math.Max(0, (network.Counters.ReceivedBytes - _previousNetwork.ReceivedBytes) / elapsedSeconds);
            sendRate = Math.Max(0, (network.Counters.SentBytes - _previousNetwork.SentBytes) / elapsedSeconds);
        }

        _previousCpu = cpuCounters;
        _previousProcessCpu = processCpu;
        _previousNetwork = network.Counters;
        _previousSampleAt = now;

        var memoryPercent = memory.TotalBytes > 0
            ? Percentage(Ratio(memory.UsedBytes, memory.TotalBytes))
            : 0;
        var cpu = new CpuMetrics(
            Round(cpuCounters is null ? processCpuPercent : cpuPercent),
            Round(processCpuPercent),
            Environment.ProcessorCount,
            ResolveCpuSource(cpuCounters is not null));
        var memoryMetrics = new MemoryMetrics(
            memory.TotalBytes,
            memory.UsedBytes,
            memory.AvailableBytes,
            Round(memoryPercent),
            _process.WorkingSet64);
        var networkMetrics = new NetworkMetrics(
            receiveRate,
            sendRate,
            network.Counters?.ReceivedBytes ?? 0,
            network.Counters?.SentBytes ?? 0,
            network.Interfaces);
        var sample = new MetricSample(now, cpu.UsagePercent, memoryMetrics.UsagePercent, receiveRate, sendRate);

        lock (_gate)
        {
            _history.Add(sample);
            if (_history.Count > MaxSamples)
                _history.RemoveRange(0, _history.Count - MaxSamples);
            _snapshot = new MetricsSnapshot(
                now, cpu, memoryMetrics, networkMetrics, SampleTopProcesses(), _history.ToArray());
        }
    }

    /// <summary>Top 10 processes by working set so a memory spike can be traced to its owner.</summary>
    private IReadOnlyList<ProcessMemoryStat> SampleTopProcesses()
    {
        var results = new List<ProcessMemoryStat>();
        foreach (var process in Process.GetProcesses())
        {
            try
            {
                results.Add(new ProcessMemoryStat(
                    process.Id,
                    process.ProcessName,
                    process.WorkingSet64,
                    process.PrivateMemorySize64,
                    process.Threads.Count));
            }
            catch (Exception)
            {
                // The process exited meanwhile or is protected; skip it for this sample.
            }
            finally
            {
                process.Dispose();
            }
        }

        return results
            .OrderByDescending(item => item.WorkingSetBytes)
            .ThenBy(item => item.Pid)
            .Take(10)
            .ToArray();
    }

    /// <summary>Live thread / heap counters for this API process.</summary>
    public SelfProcessMetrics GetSelfProcessMetrics()
    {
        try
        {
            _process.Refresh();
            return new SelfProcessMetrics(
                _process.Id,
                _process.ProcessName,
                _process.WorkingSet64,
                _process.PrivateMemorySize64,
                _process.Threads.Count,
                GC.GetTotalMemory(forceFullCollection: false));
        }
        catch (Exception exception)
        {
            _logger.LogDebug(exception, "无法读取 API 进程指标。");
            return new SelfProcessMetrics(_process.Id, "quant", 0, 0, 0, 0);
        }
    }

    private static double Ratio(double numerator, double denominator) =>
        denominator <= 0 ? 0 : numerator / denominator;

    private static double Percentage(double ratio) => Math.Clamp(ratio * 100, 0, 100);

    private static double Round(double value) => Math.Round(value, 1);


    private static string ResolveCpuSource(bool systemLevel = true)
    {
        if (!systemLevel)
            return "process";
        if (OperatingSystem.IsLinux())
            return "/proc/stat";
        if (OperatingSystem.IsWindows())
            return "GetSystemTimes";
        return "process";
    }

    private static CpuCounters? ReadCpuCounters() =>
        OperatingSystem.IsLinux() ? ReadLinuxCpu() : OperatingSystem.IsWindows() ? ReadWindowsCpu() : null;

    private static CpuCounters? ReadLinuxCpu()
    {
        try
        {
            if (!File.Exists("/proc/stat"))
                return null;
            var line = File.ReadLines("/proc/stat").FirstOrDefault();
            if (line is null || !line.StartsWith("cpu ", StringComparison.Ordinal))
                return null;

            var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 5)
                return null;
            var values = new long[parts.Length - 1];
            for (var index = 0; index < values.Length; index++)
                long.TryParse(parts[index + 1], NumberStyles.Integer, CultureInfo.InvariantCulture, out values[index]);
            var idle = values[3] + (values.Length > 4 ? values[4] : 0);
            return new CpuCounters(values.Sum(), idle);
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static CpuCounters? ReadWindowsCpu()
    {
        try
        {
            if (!GetSystemTimes(out var idle, out var kernel, out var user))
                return null;
            // Kernel time already contains idle time, so total = kernel + user.
            return new CpuCounters((long)(kernel.Value + user.Value), (long)idle.Value);
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static MemoryReading ReadMemory()
    {
        if (OperatingSystem.IsLinux())
        {
            var linux = ReadLinuxMemory();
            if (linux is not null)
                return linux;
        }
        if (OperatingSystem.IsWindows())
        {
            var windows = ReadWindowsMemory();
            if (windows is not null)
                return windows;
        }
        // 部分平台（如受限的 Windows 测试环境）无法读取系统内存计数器时，退回 .NET GC 提供的可用内存信息。
        var gcInfo = GC.GetGCMemoryInfo();
        if (gcInfo.TotalAvailableMemoryBytes > 0)
        {
            var fallbackTotal = gcInfo.TotalAvailableMemoryBytes;
            var fallbackUsed = Math.Min(fallbackTotal, Math.Max(0, gcInfo.HeapSizeBytes));
            return new MemoryReading(fallbackTotal, fallbackUsed, fallbackTotal - fallbackUsed);
        }
        return new MemoryReading(0, 0, 0);
    }

    private static MemoryReading? ReadLinuxMemory()
    {
        try
        {
            if (!File.Exists("/proc/meminfo"))
                return null;
            long total = 0;
            long available = 0;
            foreach (var line in File.ReadLines("/proc/meminfo"))
            {
                if (line.StartsWith("MemTotal:", StringComparison.Ordinal))
                    total = ParseKilobytes(line);
                else if (line.StartsWith("MemAvailable:", StringComparison.Ordinal))
                    available = ParseKilobytes(line);
            }
            if (total <= 0)
                return null;
            available = Math.Clamp(available, 0, total);
            return new MemoryReading(total * 1024, (total - available) * 1024, available * 1024);
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static long ParseKilobytes(string line)
    {
        var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length > 1 && long.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)
            ? value
            : 0;
    }

    private static MemoryReading? ReadWindowsMemory()
    {
        try
        {
            var status = new MemoryStatusEx { DwLength = (uint)Marshal.SizeOf<MemoryStatusEx>() };
            if (!GlobalMemoryStatusEx(ref status) || status.UllTotalPhys == 0)
                return null;
            var total = (long)status.UllTotalPhys;
            var available = (long)Math.Min(status.UllAvailPhys, status.UllTotalPhys);
            return new MemoryReading(total, total - available, available);
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static NetworkReading ReadNetwork() =>
        OperatingSystem.IsLinux() ? ReadLinuxNetwork() ?? ReadWindowsNetwork() : ReadWindowsNetwork();

    private static NetworkReading? ReadLinuxNetwork()
    {
        try
        {
            if (!File.Exists("/proc/net/dev"))
                return null;
            long received = 0;
            long sent = 0;
            var interfaces = new List<NetworkInterfaceStat>();
            foreach (var line in File.ReadLines("/proc/net/dev").Skip(2))
            {
                var colon = line.IndexOf(':');
                if (colon < 0)
                    continue;
                var name = line[..colon].Trim();
                // Virtual/container interfaces would double count host traffic.
                if (name.Length == 0 || name == "lo" || name.StartsWith("veth", StringComparison.Ordinal)
                    || name.StartsWith("docker", StringComparison.Ordinal)
                    || name.StartsWith("br-", StringComparison.Ordinal)
                    || name.StartsWith("virbr", StringComparison.Ordinal))
                    continue;
                var fields = line[(colon + 1)..].Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (fields.Length < 9)
                    continue;
                long.TryParse(fields[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out var rx);
                long.TryParse(fields[8], NumberStyles.Integer, CultureInfo.InvariantCulture, out var tx);
                received += rx;
                sent += tx;
                interfaces.Add(new NetworkInterfaceStat(name, rx, tx));
            }
            return new NetworkReading(new NetworkCounters(received, sent), interfaces);
        }
        catch (Exception)
        {
            return null;
        }
    }

    private static NetworkReading ReadWindowsNetwork()
    {
        long received = 0;
        long sent = 0;
        var interfaces = new List<NetworkInterfaceStat>();
        try
        {
            foreach (var nic in NetworkInterface.GetAllNetworkInterfaces())
            {
                if (nic.NetworkInterfaceType == NetworkInterfaceType.Loopback
                    || nic.OperationalStatus != OperationalStatus.Up)
                    continue;
                try
                {
                    var stats = nic.GetIPv4Statistics();
                    received += stats.BytesReceived;
                    sent += stats.BytesSent;
                    interfaces.Add(new NetworkInterfaceStat(nic.Name, stats.BytesReceived, stats.BytesSent));
                }
                catch (Exception)
                {
                    // Some virtual adapters do not expose IPv4 statistics.
                }
            }
        }
        catch (Exception)
        {
            // Keep whatever was collected so far.
        }
        return new NetworkReading(new NetworkCounters(received, sent), interfaces);
    }

    [DllImport("kernel32.dll", SetLastError = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern bool GetSystemTimes(out FileTime idleTime, out FileTime kernelTime, out FileTime userTime);

    [DllImport("kernel32.dll", SetLastError = true)]
    [DefaultDllImportSearchPaths(DllImportSearchPath.System32)]
    private static extern bool GlobalMemoryStatusEx(ref MemoryStatusEx status);

    [StructLayout(LayoutKind.Sequential)]
    private struct FileTime
    {
        public uint DwLowDateTime;
        public uint DwHighDateTime;

        public readonly ulong Value => ((ulong)DwHighDateTime << 32) | DwLowDateTime;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct MemoryStatusEx
    {
        public uint DwLength;
        public uint DwMemoryLoad;
        public ulong UllTotalPhys;
        public ulong UllAvailPhys;
        public ulong UllTotalPageFile;
        public ulong UllAvailPageFile;
        public ulong UllTotalVirtual;
        public ulong UllAvailVirtual;
        public ulong UllAvailExtendedVirtual;
    }

    private sealed record CpuCounters(long Total, long Idle);

    private sealed record NetworkCounters(long ReceivedBytes, long SentBytes);

    private sealed record MemoryReading(long TotalBytes, long UsedBytes, long AvailableBytes);

    private sealed record NetworkReading(NetworkCounters? Counters, IReadOnlyList<NetworkInterfaceStat> Interfaces);
}

/// <summary>Latest sampled values plus a copy of the short history.</summary>
public sealed record MetricsSnapshot(
    DateTimeOffset CollectedAtUtc,
    CpuMetrics Cpu,
    MemoryMetrics Memory,
    NetworkMetrics Network,
    IReadOnlyList<ProcessMemoryStat> TopProcesses,
    IReadOnlyList<MetricSample> History);
