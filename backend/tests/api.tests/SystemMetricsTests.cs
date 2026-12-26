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
        Assert.NotNull(metrics.Disks);
        Assert.All(metrics.Disks, disk =>
        {
            Assert.False(string.IsNullOrWhiteSpace(disk.MountPoint));
            Assert.Contains(disk.Role, new[] { "system", "data" });
            Assert.True(disk.TotalBytes > 0);
            Assert.InRange(disk.UsagePercent, 0, 100);
            Assert.True(disk.FreeBytes >= 0);
            Assert.Equal(disk.TotalBytes, disk.UsedBytes + disk.FreeBytes);
        });
        Assert.Contains(metrics.Disks, disk => disk.Role == "system");
        }
        finally
        {
            await service.StopAsync(CancellationToken.None);
        }
    }

    [Fact]
    public void BuildDiskMetrics_ReturnsSystemDiskWithCapacityAndUsage()
    {
        var configuration = new ConfigurationBuilder().Build();
        var service = new SystemMetricsService(configuration, NullLogger<SystemMetricsService>.Instance);

        var disks = service.BuildDiskMetrics();

        Assert.NotEmpty(disks);
        var system = disks.First(disk => disk.Role == "system");
        Assert.True(system.TotalBytes > 0);
        Assert.True(system.UsedBytes >= 0);
        Assert.True(system.FreeBytes >= 0);
        Assert.Equal(system.TotalBytes, system.UsedBytes + system.FreeBytes);
        Assert.InRange(system.UsagePercent, 0, 100);
        Assert.False(string.IsNullOrWhiteSpace(system.MountPoint));
        Assert.Contains(disks, disk => disk.Role == "data" || disk.Role == "system");
    }
}
