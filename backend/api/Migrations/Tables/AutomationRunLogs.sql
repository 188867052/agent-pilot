-- AP-164：定时任务运行记录（自动调度 + 手动触发）。
IF OBJECT_ID(N'[automation].[AutomationRunLogs]', N'U') IS NULL
CREATE TABLE [automation].[AutomationRunLogs] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_AutomationRunLogs] PRIMARY KEY,
    [TaskKey] NVARCHAR(64) NOT NULL,
    [Trigger] NVARCHAR(16) NOT NULL,
    [RanAtUtc] DATETIME2(7) NOT NULL,
    [AffectedCount] INT NOT NULL DEFAULT (0),
    [Message] NVARCHAR(MAX) NOT NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[AutomationRunLogs]') AND name = N'IX_AutomationRunLogs_TaskKey_RanAtUtc')
CREATE INDEX [IX_AutomationRunLogs_TaskKey_RanAtUtc] ON [automation].[AutomationRunLogs] ([TaskKey], [RanAtUtc]);
