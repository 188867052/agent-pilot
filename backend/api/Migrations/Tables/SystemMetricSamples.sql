-- AP-253：系统监控历史采样表（原仅存进程内存的最近 60 个采样点，重启即清空）。
CREATE TABLE [system].[SystemMetricSamples] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_SystemMetricSamples] PRIMARY KEY,
    [CollectedAtUtc] DATETIME2(7) NOT NULL,
    [CpuPercent] FLOAT NOT NULL,
    [MemoryPercent] FLOAT NOT NULL,
    [ReceiveBytesPerSecond] FLOAT NOT NULL,
    [SendBytesPerSecond] FLOAT NOT NULL
);

CREATE INDEX [IX_SystemMetricSamples_CollectedAtUtc] ON [system].[SystemMetricSamples] ([CollectedAtUtc]);
