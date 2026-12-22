CREATE TABLE IF NOT EXISTS [IssueHistories] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_IssueHistories] PRIMARY KEY AUTOINCREMENT,
    [IssueId] INTEGER NOT NULL,
    [ActorId] INTEGER NOT NULL,
    [Field] TEXT NOT NULL,
    [FieldLabel] TEXT NOT NULL,
    [OldValue] TEXT NULL,
    [NewValue] TEXT NULL,
    [CreatedAtUtc] TEXT NOT NULL,
    CONSTRAINT [FK_IssueHistories_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_IssueHistories_Users_ActorId]
        FOREIGN KEY ([ActorId]) REFERENCES [Users] ([Id]) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS [IX_IssueHistories_IssueId_Id] ON [IssueHistories] ([IssueId], [Id]);
