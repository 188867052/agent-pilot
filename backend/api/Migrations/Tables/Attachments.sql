CREATE TABLE IF NOT EXISTS [Attachments] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_Attachments] PRIMARY KEY AUTOINCREMENT,
    [IssueId] INTEGER NOT NULL,
    [UploaderId] INTEGER NOT NULL,
    [FileName] TEXT NOT NULL,
    [ContentType] TEXT NOT NULL,
    [SizeBytes] INTEGER NOT NULL,
    [Content] BLOB NOT NULL,
    [CreatedAtUtc] TEXT NOT NULL,
    CONSTRAINT [FK_Attachments_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_Attachments_Users_UploaderId]
        FOREIGN KEY ([UploaderId]) REFERENCES [Users] ([Id]) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS [IX_Attachments_IssueId_Id] ON [Attachments] ([IssueId], [Id]);
