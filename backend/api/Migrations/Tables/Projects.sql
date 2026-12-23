CREATE TABLE IF NOT EXISTS [Projects] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_Projects] PRIMARY KEY AUTOINCREMENT,
    [Key] TEXT NOT NULL,
    [Name] TEXT NOT NULL,
    [Description] TEXT NULL,
    [LeadUserId] INTEGER NULL,
    [AutoMergeAndDeploy] INTEGER NOT NULL DEFAULT 1,
    [SortOrder] INTEGER NOT NULL DEFAULT 0,
    [CreatedAtUtc] TEXT NOT NULL,
    CONSTRAINT [FK_Projects_Users_LeadUserId]
        FOREIGN KEY ([LeadUserId]) REFERENCES [Users] ([Id]) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS [IX_Projects_Key] ON [Projects] ([Key]);
CREATE INDEX IF NOT EXISTS [IX_Projects_LeadUserId] ON [Projects] ([LeadUserId]);
