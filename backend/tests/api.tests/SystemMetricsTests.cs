using AgentPilot.Api.Controllers;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Tests;

public sealed class SystemMetricsTests
{
    [Fact]
    public async Task GetMetrics_ReturnsRuntimeAndDatabaseSnapshot()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var controller = new SystemMetricsController(context);

        var action = await controller.GetMetrics(CancellationToken.None);
        var ok = Assert.IsType<OkObjectResult>(action.Result);
        var metrics = Assert.IsType<AgentPilot.Api.Contracts.SystemMetricsDto>(ok.Value);

        Assert.False(string.IsNullOrWhiteSpace(metrics.HostName));
        Assert.False(string.IsNullOrWhiteSpace(metrics.OsDescription));
        Assert.False(string.IsNullOrWhiteSpace(metrics.FrameworkDescription));
        Assert.True(metrics.UptimeSeconds >= 0);
        Assert.InRange(metrics.ProcessCpuPercent, 0, 100);
        Assert.True(metrics.WorkingSetBytes > 0);
        Assert.True(metrics.SystemTotalMemoryBytes > 0);
        Assert.True(metrics.DatabaseHealthy);
        Assert.False(string.IsNullOrWhiteSpace(metrics.DatabaseName));
        Assert.True(metrics.CollectedAtUtc >= metrics.StartedAtUtc);

        // AP-214 打回：补充主机 CPU / 负载 / 线程 / 网络 / 数据库 / API 请求等监控指标。
        Assert.True(metrics.ProcessorCount >= 1);
        Assert.InRange(metrics.HostCpuPercent, 0, 100);
        Assert.True(metrics.Load1 >= 0 && metrics.Load5 >= 0 && metrics.Load15 >= 0);
        Assert.True(metrics.ProcessThreads >= 0);
        Assert.True(metrics.ProcessOpenFiles >= 0);
        Assert.True(metrics.ManagedHeapBytes > 0);
        Assert.True(metrics.Gen0Collections >= 0);
        Assert.True(metrics.NetworkRxBytes >= 0 && metrics.NetworkTxBytes >= 0);
        Assert.True(metrics.NetworkRxBytesPerSecond >= 0 && metrics.NetworkTxBytesPerSecond >= 0);
        Assert.True(metrics.DatabaseLatencyMs >= 0);
        Assert.True(metrics.DatabaseSessions >= 0);
        Assert.False(string.IsNullOrWhiteSpace(metrics.DatabaseServerVersion));
        Assert.True(metrics.RequestsLast5Min >= 0);
        Assert.True(metrics.AverageRequestMsLast5Min >= 0);
    }
}
