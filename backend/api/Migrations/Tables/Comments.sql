CREATE TABLE IF NOT EXISTS [Comments] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_Comments] PRIMARY KEY AUTOINCREMENT,
    [IssueId] INTEGER NOT NULL,
    [AuthorId] INTEGER NOT NULL,
    [Body] TEXT NOT NULL,
    [CreatedAtUtc] TEXT NOT NULL,
    [UpdatedAtUtc] TEXT NULL,
    CONSTRAINT [FK_Comments_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_Comments_Users_AuthorId]
        FOREIGN KEY ([AuthorId]) REFERENCES [Users] ([Id]) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS [IX_Comments_IssueId_Id] ON [Comments] ([IssueId], [Id]);
