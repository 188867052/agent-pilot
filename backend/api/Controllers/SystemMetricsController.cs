using System.Data;
using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-214：运行时系统监控指标（CPU / 内存 / 负载 / 磁盘 / 网络 / 运行时长 / 数据库 / API 请求）。</summary>
[ApiController]
[Authorize]
[Route("api/system")]
public sealed class SystemMetricsController(AppDbContext db) : ControllerBase
{
    private static readonly object CpuLock = new();
    private static (double CpuTicks, DateTimeOffset At, double Percent) _lastCpuSample;

    private static readonly object HostCpuLock = new();
    private static (long Total, long Idle, DateTimeOffset At, double Percent) _lastHostCpuSample;

    private static readonly object NetworkLock = new();
    private static (long Rx, long Tx, DateTimeOffset At, double RxRate, double TxRate) _lastNetworkSample;

    [HttpGet("metrics")]
    public async Task<ActionResult<SystemMetricsDto>> GetMetrics(CancellationToken cancellationToken)
    {
        var process = Process.GetCurrentProcess();
        var now = DateTimeOffset.UtcNow;
        var startedAt = new DateTimeOffset(process.StartTime.ToUniversalTime());
        var cpuPercent = SampleCpuPercent(process, now);
        var hostCpuPercent = SampleHostCpuPercent(now);
        var (load1, load5, load15) = ReadLoadAverage();
        var (totalMem, availableMem) = ReadSystemMemory();
        var (netRx, netTx, netRxRate, netTxRate) = SampleNetwork(now);

        bool dbHealthy;
        string dbName;
        try
        {
            dbHealthy = await db.Database.CanConnectAsync(cancellationToken);
            dbName = db.Database.GetDbConnection().Database;
        }
        catch
        {
            dbHealthy = false;
            dbName = "-";
        }

        var dbDetails = dbHealthy
            ? await TryReadDatabaseDetailsAsync(cancellationToken)
            : DatabaseDetails.Empty;
        var requestStats = await TryReadRequestStatsAsync(now, cancellationToken);

        var workingSet = process.WorkingSet64;
        var privateMem = process.PrivateMemorySize64;
        var systemUsedPercent = totalMem > 0
            ? Math.Round((double)(totalMem - availableMem) / totalMem * 100, 1)
            : 0;

        return Ok(new SystemMetricsDto(
            HostName: Environment.MachineName,
            OsDescription: RuntimeInformation.OSDescription.Trim(),
            FrameworkDescription: RuntimeInformation.FrameworkDescription.Trim(),
            StartedAtUtc: startedAt,
            UptimeSeconds: Math.Round((now - startedAt).TotalSeconds, 1),
            ProcessorCount: Math.Max(1, Environment.ProcessorCount),
            HostCpuPercent: hostCpuPercent,
            Load1: load1,
            Load5: load5,
            Load15: load15,
            ProcessCpuPercent: cpuPercent,
            ProcessThreads: ReadProcessThreads(process),
            ProcessOpenFiles: ReadProcessOpenFiles(),
            WorkingSetBytes: workingSet,
            PrivateMemoryBytes: privateMem,
            ManagedHeapBytes: GC.GetTotalMemory(forceFullCollection: false),
            Gen0Collections: GC.CollectionCount(0),
            Gen1Collections: GC.CollectionCount(1),
            Gen2Collections: GC.CollectionCount(2),
            SystemTotalMemoryBytes: totalMem,
            SystemAvailableMemoryBytes: availableMem,
            MemoryUsagePercent: systemUsedPercent,
            Disks: ReadDisks(),
            NetworkRxBytes: netRx,
            NetworkTxBytes: netTx,
            NetworkRxBytesPerSecond: netRxRate,
            NetworkTxBytesPerSecond: netTxRate,
            DatabaseName: dbName,
            DatabaseHealthy: dbHealthy,
            DatabaseLatencyMs: dbDetails.LatencyMs,
            DatabaseSizeBytes: dbDetails.SizeBytes,
            DatabaseSessions: dbDetails.Sessions,
            DatabaseServerVersion: dbDetails.ServerVersion,
            RequestsLast5Min: requestStats.Count,
            RequestErrorsLast5Min: requestStats.Errors,
            AverageRequestMsLast5Min: requestStats.AverageMs,
            MaxRequestMsLast5Min: requestStats.MaxMs,
            CollectedAtUtc: now));
    }

    private readonly record struct DatabaseDetails(double LatencyMs, long SizeBytes, int Sessions, string ServerVersion)
    {
        public static DatabaseDetails Empty => new(0, 0, 0, "");
    }

    private readonly record struct RequestStats(int Count, int Errors, double AverageMs, long MaxMs)
    {
        public static RequestStats Empty => new(0, 0, 0, 0);
    }

    private async Task<DatabaseDetails> TryReadDatabaseDetailsAsync(CancellationToken cancellationToken)
    {
        var connection = db.Database.GetDbConnection();
        var shouldClose = connection.State != ConnectionState.Open;
        try
        {
            if (shouldClose) await connection.OpenAsync(cancellationToken);

            var stopwatch = Stopwatch.StartNew();
            using (var ping = connection.CreateCommand())
            {
                ping.CommandText = "SELECT 1";
                await ping.ExecuteScalarAsync(cancellationToken);
            }
            stopwatch.Stop();

            long sizeBytes = 0;
            int sessions = 0;
            var serverVersion = "";
            using (var command = connection.CreateCommand())
            {
                command.CommandText =
                    "SELECT (SELECT CAST(SUM(CAST(size AS bigint)) * 8192 AS bigint) FROM sys.database_files), " +
                    "(SELECT COUNT(*) FROM sys.dm_exec_sessions WHERE database_id = DB_ID()), " +
                    "CAST(SERVERPROPERTY('ProductVersion') AS nvarchar(128)), " +
                    "CAST(SERVERPROPERTY('Edition') AS nvarchar(128))";
                using var reader = await command.ExecuteReaderAsync(cancellationToken);
                if (await reader.ReadAsync(cancellationToken))
                {
                    if (!reader.IsDBNull(0)) sizeBytes = Convert.ToInt64(reader.GetValue(0), CultureInfo.InvariantCulture);
                    if (!reader.IsDBNull(1)) sessions = Convert.ToInt32(reader.GetValue(1), CultureInfo.InvariantCulture);
                    var productVersion = reader.IsDBNull(2) ? "" : Convert.ToString(reader.GetValue(2), CultureInfo.InvariantCulture) ?? "";
                    var edition = reader.IsDBNull(3) ? "" : Convert.ToString(reader.GetValue(3), CultureInfo.InvariantCulture) ?? "";
                    serverVersion = string.Join(" ", new[] { edition.Trim(), productVersion.Trim() }.Where(part => part.Length > 0));
                }
            }

            return new DatabaseDetails(Math.Round(stopwatch.Elapsed.TotalMilliseconds, 2), sizeBytes, sessions, serverVersion);
        }
        catch
        {
            // 数据库辅助指标（大小/会话/版本）权限不足或查询失败时不拖垮整份快照。
            return DatabaseDetails.Empty;
        }
        finally
        {
            if (shouldClose && connection.State == ConnectionState.Open)
                await connection.CloseAsync();
        }
    }

    private async Task<RequestStats> TryReadRequestStatsAsync(DateTimeOffset now, CancellationToken cancellationToken)
    {
        try
        {
            var since = now.AddMinutes(-5);
            var rows = await db.ApiLogs.AsNoTracking()
                .Where(log => log.RequestedAtUtc >= since)
                .Select(log => new { log.Succeeded, log.DurationMs })
                .ToListAsync(cancellationToken);
            if (rows.Count == 0) return RequestStats.Empty;
            return new RequestStats(
                rows.Count,
                rows.Count(item => !item.Succeeded),
                Math.Round(rows.Average(item => (double)item.DurationMs), 1),
                rows.Max(item => item.DurationMs));
        }
        catch
        {
            return RequestStats.Empty;
        }
    }

    private static double SampleCpuPercent(Process process, DateTimeOffset now)
    {
        var cpuTicks = process.TotalProcessorTime.TotalMilliseconds;
        lock (CpuLock)
        {
            if (_lastCpuSample.At == default)
            {
                _lastCpuSample = (cpuTicks, now, 0);
                return 0;
            }

            var elapsedMs = (now - _lastCpuSample.At).TotalMilliseconds;
            if (elapsedMs < 100)
                return _lastCpuSample.Percent;
            var deltaCpu = Math.Max(0, cpuTicks - _lastCpuSample.CpuTicks);
            var cores = Math.Max(1, Environment.ProcessorCount);
            var percent = Math.Min(100, Math.Round(deltaCpu / (elapsedMs * cores) * 100, 1));
            _lastCpuSample = (cpuTicks, now, percent);
            return percent;
        }
    }

    /// <summary>主机整体 CPU 使用率：读取 /proc/stat 两次采样的非空闲占比。</summary>
    private static double SampleHostCpuPercent(DateTimeOffset now)
    {
        try
        {
            if (!OperatingSystem.IsLinux() || !System.IO.File.Exists("/proc/stat")) return 0;
            var line = System.IO.File.ReadLines("/proc/stat").FirstOrDefault(item => item.StartsWith("cpu ", StringComparison.Ordinal));
            if (line is null) return 0;
            var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 5) return 0;
            long total = 0;
            var count = Math.Min(parts.Length, 9); // user..steal（最多 8 个时间字段）
            for (var i = 1; i < count; i += 1)
            {
                if (long.TryParse(parts[i], NumberStyles.Integer, CultureInfo.InvariantCulture, out var value)) total += value;
            }
            var idle = 0L;
            if (long.TryParse(parts[4], NumberStyles.Integer, CultureInfo.InvariantCulture, out var idleValue)) idle += idleValue;
            if (parts.Length > 5 && long.TryParse(parts[5], NumberStyles.Integer, CultureInfo.InvariantCulture, out var iowait)) idle += iowait;

            lock (HostCpuLock)
            {
                if (_lastHostCpuSample.At == default)
                {
                    _lastHostCpuSample = (total, idle, now, 0);
                    return 0;
                }
                var deltaTotal = total - _lastHostCpuSample.Total;
                if (deltaTotal <= 0) return _lastHostCpuSample.Percent;
                var deltaIdle = idle - _lastHostCpuSample.Idle;
                var percent = Math.Clamp(Math.Round((double)(deltaTotal - deltaIdle) / deltaTotal * 100, 1), 0, 100);
                _lastHostCpuSample = (total, idle, now, percent);
                return percent;
            }
        }
        catch
        {
            return 0;
        }
    }

    private static (double Load1, double Load5, double Load15) ReadLoadAverage()
    {
        try
        {
            if (!OperatingSystem.IsLinux() || !System.IO.File.Exists("/proc/loadavg")) return (0, 0, 0);
            var parts = System.IO.File.ReadAllText("/proc/loadavg").Split(' ', StringSplitOptions.RemoveEmptyEntries);
            if (parts.Length < 3) return (0, 0, 0);
            static double Parse(string text) =>
                double.TryParse(text, NumberStyles.Float, CultureInfo.InvariantCulture, out var value) ? Math.Round(value, 2) : 0;
            return (Parse(parts[0]), Parse(parts[1]), Parse(parts[2]));
        }
        catch
        {
            return (0, 0, 0);
        }
    }

    private static int ReadProcessThreads(Process process)
    {
        try
        {
            return process.Threads.Count;
        }
        catch
        {
            return 0;
        }
    }

    private static int ReadProcessOpenFiles()
    {
        try
        {
            if (!OperatingSystem.IsLinux() || !Directory.Exists("/proc/self/fd")) return 0;
            return Directory.GetFiles("/proc/self/fd").Length;
        }
        catch
        {
            return 0;
        }
    }

    /// <summary>网络累计收发与实时速率：读取 /proc/net/dev（排除 lo 回环）。</summary>
    private static (long Rx, long Tx, double RxRate, double TxRate) SampleNetwork(DateTimeOffset now)
    {
        try
        {
            if (!OperatingSystem.IsLinux() || !System.IO.File.Exists("/proc/net/dev")) return (0, 0, 0, 0);
            long rx = 0, tx = 0;
            foreach (var line in System.IO.File.ReadLines("/proc/net/dev").Skip(2))
            {
                var colon = line.IndexOf(':');
                if (colon < 0) continue;
                var name = line[..colon].Trim();
                if (name == "lo") continue;
                var columns = line[(colon + 1)..].Split(' ', StringSplitOptions.RemoveEmptyEntries);
                if (columns.Length < 9) continue;
                if (long.TryParse(columns[0], NumberStyles.Integer, CultureInfo.InvariantCulture, out var received)) rx += received;
                if (long.TryParse(columns[8], NumberStyles.Integer, CultureInfo.InvariantCulture, out var sent)) tx += sent;
            }

            lock (NetworkLock)
            {
                if (_lastNetworkSample.At == default)
                {
                    _lastNetworkSample = (rx, tx, now, 0, 0);
                    return (rx, tx, 0, 0);
                }
                var elapsed = (now - _lastNetworkSample.At).TotalSeconds;
                if (elapsed < 0.2)
                    return (rx, tx, _lastNetworkSample.RxRate, _lastNetworkSample.TxRate);
                var rxRate = Math.Max(0, (rx - _lastNetworkSample.Rx) / elapsed);
                var txRate = Math.Max(0, (tx - _lastNetworkSample.Tx) / elapsed);
                _lastNetworkSample = (rx, tx, now, rxRate, txRate);
                return (rx, tx, Math.Round(rxRate, 1), Math.Round(txRate, 1));
            }
        }
        catch
        {
            return (0, 0, 0, 0);
        }
    }

    private static (long Total, long Available) ReadSystemMemory()
    {
        try
        {
            if (System.IO.File.Exists("/proc/meminfo"))
            {
                long total = 0, available = 0;
                foreach (var line in System.IO.File.ReadLines("/proc/meminfo"))
                {
                    if (line.StartsWith("MemTotal:", StringComparison.Ordinal))
                        total = ParseKb(line) * 1024;
                    else if (line.StartsWith("MemAvailable:", StringComparison.Ordinal))
                        available = ParseKb(line) * 1024;
                    if (total > 0 && available > 0) break;
                }
                if (total > 0) return (total, Math.Min(available, total));
            }
        }
        catch
        {
            // 读取失败时回退到 GC 内存信息。
        }

        var gc = GC.GetGCMemoryInfo();
        var fallbackTotal = gc.TotalAvailableMemoryBytes;
        var fallbackAvailable = Math.Max(0, fallbackTotal - gc.HeapSizeBytes);
        return (fallbackTotal, fallbackAvailable);
    }

    private static long ParseKb(string line)
    {
        var parts = line.Split(' ', StringSplitOptions.RemoveEmptyEntries);
        return parts.Length >= 2 && long.TryParse(parts[1], NumberStyles.Integer, CultureInfo.InvariantCulture, out var kb)
            ? kb : 0;
    }

    private static IReadOnlyList<DiskUsageDto> ReadDisks()
    {
        var result = new List<DiskUsageDto>();
        try
        {
            IEnumerable<DriveInfo> drives = OperatingSystem.IsLinux()
                ? [new DriveInfo("/")]
                : DriveInfo.GetDrives().Where(d => d.IsReady && d.DriveType == DriveType.Fixed);

            foreach (var drive in drives.Take(4))
            {
                if (!drive.IsReady || drive.TotalSize <= 0) continue;
                var free = Math.Max(0, drive.AvailableFreeSpace);
                var usedPercent = Math.Round((double)(drive.TotalSize - free) / drive.TotalSize * 100, 1);
                result.Add(new DiskUsageDto(
                    OperatingSystem.IsLinux() ? "/" : drive.Name.TrimEnd('\\'),
                    drive.TotalSize, free, usedPercent));
            }
        }
        catch
        {
            // 容器或权限受限时返回空磁盘列表，不影响其它指标。
        }
        return result;
    }
}
