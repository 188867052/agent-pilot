using AgentPilot.Api.Contracts;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Monitoring;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

public sealed class SystemMetricsTests
{
    [Fact]
    public async Task GetMetrics_ReturnsQuantHubAlignedSnapshot()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:Default"] = database.ConnectionString
            })
            .Build();
        var service = new SystemMetricsService(configuration, NullLogger<SystemMetricsService>.Instance);
        await service.StartAsync(CancellationToken.None);
        try
        {
            var controller = new SystemMetricsController(service, context, configuration);

            var action = controller.GetMetrics();
        var ok = Assert.IsType<OkObjectResult>(action.Result);
        var metrics = Assert.IsType<SystemStatusResponse>(ok.Value);

        Assert.False(string.IsNullOrWhiteSpace(metrics.Platform));
        Assert.False(string.IsNullOrWhiteSpace(metrics.OsDescription));
        Assert.True(metrics.UptimeSeconds >= 0);
        Assert.Equal(SystemMetricsService.SampleIntervalSeconds, metrics.SampleIntervalSeconds);
        Assert.True(metrics.Cpu.ProcessorCount >= 1);
        Assert.InRange(metrics.Cpu.UsagePercent, 0, 100);
        Assert.InRange(metrics.Cpu.ProcessUsagePercent, 0, 100);
        Assert.True(metrics.Memory.TotalBytes > 0);
        Assert.InRange(metrics.Memory.UsagePercent, 0, 100);
        Assert.True(metrics.Memory.ProcessWorkingSetBytes > 0);
        Assert.True(metrics.Network.ReceiveBytesPerSecond >= 0);
        Assert.True(metrics.Network.SendBytesPerSecond >= 0);
        Assert.Equal("SqlServer", metrics.Database.Provider);
        Assert.True(metrics.Database.TotalSizeBytes > 0);
        Assert.True(metrics.Database.FileSizeBytes > 0);
        Assert.True(metrics.SelfProcess.Pid > 0);
        Assert.False(string.IsNullOrWhiteSpace(metrics.SelfProcess.Name));
        Assert.True(metrics.SelfProcess.Threads > 0);
        Assert.NotNull(metrics.TopProcesses);
        Assert.NotNull(metrics.History);
        Assert.NotNull(metrics.Network.Interfaces);
        }
        finally
        {
            await service.StopAsync(CancellationToken.None);
        }
    }
}
