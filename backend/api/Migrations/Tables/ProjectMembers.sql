CREATE TABLE IF NOT EXISTS [ProjectMembers] (
    [ProjectId] INTEGER NOT NULL,
    [UserId] INTEGER NOT NULL,
    [Role] TEXT NOT NULL,
    [JoinedAtUtc] TEXT NOT NULL,
    CONSTRAINT [PK_ProjectMembers] PRIMARY KEY ([ProjectId], [UserId]),
    CONSTRAINT [FK_ProjectMembers_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [Projects] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_ProjectMembers_Users_UserId]
        FOREIGN KEY ([UserId]) REFERENCES [Users] ([Id]) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS [IX_ProjectMembers_UserId] ON [ProjectMembers] ([UserId]);
