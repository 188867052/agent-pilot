CREATE TABLE IF NOT EXISTS [ProjectAttachments] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_ProjectAttachments] PRIMARY KEY AUTOINCREMENT,
    [ProjectId] INTEGER NOT NULL,
    [UploaderId] INTEGER NOT NULL,
    [FileName] TEXT NOT NULL,
    [ContentType] TEXT NOT NULL,
    [SizeBytes] INTEGER NOT NULL,
    [Content] BLOB NOT NULL,
    [CreatedAtUtc] TEXT NOT NULL,
    CONSTRAINT [FK_ProjectAttachments_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [Projects] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_ProjectAttachments_Users_UploaderId]
        FOREIGN KEY ([UploaderId]) REFERENCES [Users] ([Id]) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS [IX_ProjectAttachments_ProjectId_Id] ON [ProjectAttachments] ([ProjectId], [Id]);
