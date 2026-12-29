-- AP-296：系统告警事件表（慢调用 / 失败率 / 日志丢弃 / 服务重启 / 数据库增长）。
IF OBJECT_ID(N'[system].[SystemAlerts]', N'U') IS NULL
CREATE TABLE [system].[SystemAlerts] (
    [Id] BIGINT IDENTITY(1,1) NOT NULL CONSTRAINT [PK_SystemAlerts] PRIMARY KEY,
    [Type] NVARCHAR(64) NOT NULL,
    [Severity] NVARCHAR(16) NOT NULL DEFAULT (N'warning'),
    [Title] NVARCHAR(200) NOT NULL,
    [Message] NVARCHAR(1000) NOT NULL,
    [Status] NVARCHAR(16) NOT NULL DEFAULT (N'open'),
    [CreatedAtUtc] DATETIME2(7) NOT NULL DEFAULT (SYSUTCDATETIME()),
    [AcknowledgedAtUtc] DATETIME2(7) NULL,
    [AcknowledgedBy] NVARCHAR(120) NULL
);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[SystemAlerts]') AND name = N'IX_SystemAlerts_Status_CreatedAt')
CREATE INDEX [IX_SystemAlerts_Status_CreatedAt] ON [system].[SystemAlerts] ([Status], [CreatedAtUtc]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[SystemAlerts]') AND name = N'IX_SystemAlerts_Type_CreatedAt')
CREATE INDEX [IX_SystemAlerts_Type_CreatedAt] ON [system].[SystemAlerts] ([Type], [CreatedAtUtc]);
