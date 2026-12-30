CREATE TABLE [projects].[Sprints] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Sprints] PRIMARY KEY,
    [ProjectId] INT NOT NULL,
    [Name] NVARCHAR(120) NOT NULL,
    [Goal] NVARCHAR(MAX) NULL,
    [State] NVARCHAR(20) NOT NULL,
    [StartDate] DATETIME2(7) NULL,
    [EndDate] DATETIME2(7) NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [FK_Sprints_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [projects].[Projects] ([Id]) ON DELETE CASCADE
);

CREATE INDEX [IX_Sprints_ProjectId_State] ON [projects].[Sprints] ([ProjectId], [State]);
