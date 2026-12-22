CREATE TABLE IF NOT EXISTS [Issues] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_Issues] PRIMARY KEY AUTOINCREMENT,
    [ProjectId] INTEGER NOT NULL,
    [Number] INTEGER NOT NULL,
    [Title] TEXT NOT NULL,
    [Description] TEXT NULL,
    [Type] TEXT NOT NULL,
    [Priority] TEXT NOT NULL,
    [ColumnId] INTEGER NOT NULL,
    [SprintId] INTEGER NULL,
    [AssigneeId] INTEGER NULL,
    [ReporterId] INTEGER NOT NULL,
    [Rank] REAL NOT NULL DEFAULT 0,
    [StoryPoints] INTEGER NULL,
    [DueDate] TEXT NULL,
    [AutoExecute] INTEGER NOT NULL DEFAULT 1,
    [CreatedAtUtc] TEXT NOT NULL,
    [UpdatedAtUtc] TEXT NOT NULL,
    [CompletedAtUtc] TEXT NULL,
    CONSTRAINT [FK_Issues_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [Projects] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_Issues_BoardColumns_ColumnId]
        FOREIGN KEY ([ColumnId]) REFERENCES [BoardColumns] ([Id]) ON DELETE RESTRICT,
    CONSTRAINT [FK_Issues_Sprints_SprintId]
        FOREIGN KEY ([SprintId]) REFERENCES [Sprints] ([Id]) ON DELETE SET NULL,
    CONSTRAINT [FK_Issues_Users_AssigneeId]
        FOREIGN KEY ([AssigneeId]) REFERENCES [Users] ([Id]) ON DELETE SET NULL,
    CONSTRAINT [FK_Issues_Users_ReporterId]
        FOREIGN KEY ([ReporterId]) REFERENCES [Users] ([Id]) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX IF NOT EXISTS [IX_Issues_ProjectId_Number] ON [Issues] ([ProjectId], [Number]);
CREATE INDEX IF NOT EXISTS [IX_Issues_ColumnId_Rank] ON [Issues] ([ColumnId], [Rank]);
CREATE INDEX IF NOT EXISTS [IX_Issues_SprintId] ON [Issues] ([SprintId]);
CREATE INDEX IF NOT EXISTS [IX_Issues_AssigneeId] ON [Issues] ([AssigneeId]);
