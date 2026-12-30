CREATE TABLE [system].[DatabaseObjectExecutionLogs] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_DatabaseObjectExecutionLogs] PRIMARY KEY,
    [ExecutedAtUtc] DATETIMEOFFSET(7) NOT NULL,
    [ExecutedAtUnixMs] BIGINT NOT NULL,
    [ObjectType] NVARCHAR(32) NOT NULL,
    [ObjectName] NVARCHAR(256) NOT NULL,
    [DurationMs] BIGINT NOT NULL,
    [Succeeded] BIT NOT NULL,
    [Operation] NVARCHAR(64) NULL,
    [ErrorMessage] NVARCHAR(1000) NULL,
    -- AP-346：调用参数 JSON；密码、令牌、密钥等敏感值由采集器脱敏。
    [ParametersJson] NVARCHAR(MAX) NULL
);

CREATE INDEX [IX_DatabaseObjectExecutionLogs_ExecutedAtUnixMs]
    ON [system].[DatabaseObjectExecutionLogs] ([ExecutedAtUnixMs]);

CREATE INDEX [IX_DatabaseObjectExecutionLogs_ObjectName_ExecutedAt]
    ON [system].[DatabaseObjectExecutionLogs] ([ObjectName], [ExecutedAtUnixMs]);

CREATE INDEX [IX_DatabaseObjectExecutionLogs_DurationMs]
    ON [system].[DatabaseObjectExecutionLogs] ([DurationMs]);
