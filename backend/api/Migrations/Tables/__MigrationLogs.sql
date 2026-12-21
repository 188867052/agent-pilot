CREATE TABLE IF NOT EXISTS [__MigrationLogs] (
    [Id] INTEGER PRIMARY KEY AUTOINCREMENT,
    [BatchId] TEXT NOT NULL DEFAULT '',
    [ScriptType] TEXT NOT NULL,
    [Name] TEXT NOT NULL,
    [Checksum] TEXT NOT NULL,
    [Status] TEXT NOT NULL,
    [DurationMs] INTEGER NOT NULL DEFAULT 0,
    [Message] TEXT NOT NULL DEFAULT '',
    [AppliedAt] TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS [IX___MigrationLogs_Once]
    ON [__MigrationLogs] ([Name])
    WHERE [ScriptType] = 'Once' AND [Status] = 'Applied';
CREATE INDEX IF NOT EXISTS [IX___MigrationLogs_Batch] ON [__MigrationLogs] ([BatchId]);
CREATE INDEX IF NOT EXISTS [IX___MigrationLogs_Type_Status] ON [__MigrationLogs] ([ScriptType], [Status]);
