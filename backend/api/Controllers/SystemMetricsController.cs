using System.Runtime.InteropServices;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Monitoring;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-214 返工：系统监控接口，内容对齐 QuantHub /admin/system（CPU / 内存 / 网络 / 数据库 / 磁盘 / Top 进程 / 历史曲线）。AP-250 补充系统盘与数据盘容量。</summary>
[ApiController]
[Authorize]
[Route("api/system")]
public sealed class SystemMetricsController(
    SystemMetricsService metrics,
    AppDbContext db,
    IConfiguration configuration) : ControllerBase
{
    [HttpGet("metrics")]
    public ActionResult<SystemStatusResponse> GetMetrics()
    {
        var snapshot = metrics.GetSnapshot();
        var provider = configuration["Database:Provider"] ?? "SqlServer";
        var database = metrics.BuildDatabaseMetrics(provider, db);

        return Ok(new SystemStatusResponse(
            snapshot.CollectedAtUtc,
            OperatingSystem.IsLinux() ? "Linux" : OperatingSystem.IsWindows() ? "Windows" : "Other",
            $"{RuntimeInformation.OSDescription} ({RuntimeInformation.OSArchitecture})",
            Math.Round(metrics.UptimeSeconds, 1),
            SystemMetricsService.SampleIntervalSeconds,
            snapshot.Cpu,
            snapshot.Memory,
            snapshot.Network,
            database,
            metrics.BuildDiskMetrics(),
            metrics.GetSelfProcessMetrics(),
            snapshot.TopProcesses,
            snapshot.History));
    }
}
