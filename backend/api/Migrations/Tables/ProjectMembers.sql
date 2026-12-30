CREATE TABLE [projects].[ProjectMembers] (
    [ProjectId] INT NOT NULL,
    [UserId] INT NOT NULL,
    [Role] NVARCHAR(16) NOT NULL,
    [JoinedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [PK_ProjectMembers] PRIMARY KEY ([ProjectId], [UserId]),
    CONSTRAINT [FK_ProjectMembers_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [projects].[Projects] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_ProjectMembers_Users_UserId]
        FOREIGN KEY ([UserId]) REFERENCES [auth].[Users] ([Id]) ON DELETE CASCADE
);

CREATE INDEX [IX_ProjectMembers_UserId] ON [projects].[ProjectMembers] ([UserId]);
