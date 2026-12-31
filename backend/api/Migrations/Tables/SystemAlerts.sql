-- AP-296：系统告警事件表（慢调用 / 失败率 / 日志丢弃 / 服务重启 / 数据库增长）。
CREATE TABLE [system].[SystemAlerts] (
    [Id] BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_SystemAlerts] PRIMARY KEY,
    [Type] NVARCHAR(64) NOT NULL,
    [Severity] NVARCHAR(16) NOT NULL DEFAULT (N'warning'),
    [Title] NVARCHAR(200) NOT NULL,
    [Message] NVARCHAR(1000) NOT NULL,
    [Status] NVARCHAR(16) NOT NULL DEFAULT (N'open'),
    [CreatedAtUtc] DATETIME2(7) NOT NULL DEFAULT (SYSUTCDATETIME()),
    [AcknowledgedAtUtc] DATETIME2(7) NULL,
    [AcknowledgedBy] NVARCHAR(120) NULL,
    -- AP-347：同一告警未处理期间的发生次数、最近发生时间与自动恢复时间（存量库由 SchemaSynchronizer 按本脚本补齐）。
    [OccurrenceCount] INT NOT NULL CONSTRAINT [DF_SystemAlerts_OccurrenceCount] DEFAULT (1),
    [LastOccurredAtUtc] DATETIME2(7) NULL,
    [ResolvedAtUtc] DATETIME2(7) NULL
);
CREATE INDEX [IX_SystemAlerts_Status_CreatedAt] ON [system].[SystemAlerts] ([Status], [CreatedAtUtc]);
CREATE INDEX [IX_SystemAlerts_Type_CreatedAt] ON [system].[SystemAlerts] ([Type], [CreatedAtUtc]);
