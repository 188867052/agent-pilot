CREATE TABLE IF NOT EXISTS [Sprints] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_Sprints] PRIMARY KEY AUTOINCREMENT,
    [ProjectId] INTEGER NOT NULL,
    [Name] TEXT NOT NULL,
    [Goal] TEXT NULL,
    [State] TEXT NOT NULL,
    [StartDate] TEXT NULL,
    [EndDate] TEXT NULL,
    [CreatedAtUtc] TEXT NOT NULL,
    CONSTRAINT [FK_Sprints_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [Projects] ([Id]) ON DELETE CASCADE
);

CREATE INDEX IF NOT EXISTS [IX_Sprints_ProjectId_State] ON [Sprints] ([ProjectId], [State]);
