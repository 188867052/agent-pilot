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
    }
}
