CREATE TABLE IF NOT EXISTS [ApiLogs] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_ApiLogs] PRIMARY KEY AUTOINCREMENT,
    [RequestedAtUtc] TEXT NOT NULL,
    [RequestedAtUnixMs] INTEGER NOT NULL,
    [Method] TEXT NOT NULL,
    [Path] TEXT NOT NULL,
    [QueryString] TEXT NULL,
    [RouteTemplate] TEXT NULL,
    [StatusCode] INTEGER NOT NULL,
    [DurationMs] INTEGER NOT NULL,
    [Succeeded] INTEGER NOT NULL
);

CREATE INDEX IF NOT EXISTS [IX_ApiLogs_RequestedAtUnixMs] ON [ApiLogs] ([RequestedAtUnixMs]);
CREATE INDEX IF NOT EXISTS [IX_ApiLogs_DurationMs] ON [ApiLogs] ([DurationMs]);
