-- AP-164：定时任务运行记录（自动调度 + 手动触发）。
CREATE TABLE IF NOT EXISTS [AutomationRunLogs] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_AutomationRunLogs] PRIMARY KEY AUTOINCREMENT,
    [TaskKey] TEXT NOT NULL,
    [Trigger] TEXT NOT NULL,
    [RanAtUtc] TEXT NOT NULL,
    [AffectedCount] INTEGER NOT NULL DEFAULT 0,
    [Message] TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS [IX_AutomationRunLogs_TaskKey_RanAtUtc] ON [AutomationRunLogs] ([TaskKey], [RanAtUtc]);
