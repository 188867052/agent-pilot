namespace AgentPilot.Api.Models;

/// <summary>AP-253：系统监控历史采样点（每个采样周期写入一行，供重启后恢复历史曲线）。</summary>
public sealed class SystemMetricSample
{
    public long Id { get; set; }

    public DateTime CollectedAtUtc { get; set; }

    public double CpuPercent { get; set; }

    public double MemoryPercent { get; set; }

    public double ReceiveBytesPerSecond { get; set; }

    public double SendBytesPerSecond { get; set; }
}
