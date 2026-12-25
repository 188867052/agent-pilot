using System.Diagnostics;
using System.Globalization;
using System.Runtime.InteropServices;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-214：运行时系统监控指标（CPU / 内存 / 磁盘 / 运行时长 / 数据库连通性）。</summary>
[ApiController]
[Authorize]
[Route("api/system")]
public sealed class SystemMetricsController(AppDbContext db) : ControllerBase
{
    private static readonly object CpuLock = new();
    private static (double CpuTicks, DateTimeOffset At, double Percent) _lastCpuSample;

    [HttpGet("metrics")]
    public async Task<ActionResult<SystemMetricsDto>> GetMetrics(CancellationToken cancellationToken)
    {
        var process = Process.GetCurrentProcess();
        var now = DateTimeOffset.UtcNow;
        var startedAt = new DateTimeOffset(process.StartTime.ToUniversalTime());
        var cpuPercent = SampleCpuPercent(process, now);
        var (totalMem, availableMem) = ReadSystemMemory();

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
            ProcessCpuPercent: cpuPercent,
            WorkingSetBytes: workingSet,
            PrivateMemoryBytes: privateMem,
            SystemTotalMemoryBytes: totalMem,
            SystemAvailableMemoryBytes: availableMem,
            MemoryUsagePercent: systemUsedPercent,
            Disks: ReadDisks(),
            DatabaseName: dbName,
            DatabaseHealthy: dbHealthy,
            CollectedAtUtc: now));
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
