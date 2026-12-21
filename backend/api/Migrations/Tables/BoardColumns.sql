CREATE TABLE IF NOT EXISTS [BoardColumns] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_BoardColumns] PRIMARY KEY AUTOINCREMENT,
    [ProjectId] INTEGER NOT NULL,
    [Name] TEXT NOT NULL,
    [Category] TEXT NOT NULL,
    [SortOrder] INTEGER NOT NULL DEFAULT 0,
    [WipLimit] INTEGER NULL,
    CONSTRAINT [FK_BoardColumns_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [Projects] ([Id]) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS [IX_BoardColumns_ProjectId_SortOrder] ON [BoardColumns] ([ProjectId], [SortOrder]);
