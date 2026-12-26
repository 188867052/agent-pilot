IF OBJECT_ID(N'[dbo].[Sprints]', N'U') IS NULL
CREATE TABLE [dbo].[Sprints] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Sprints] PRIMARY KEY,
    [ProjectId] INT NOT NULL,
    [Name] NVARCHAR(120) NOT NULL,
    [Goal] NVARCHAR(MAX) NULL,
    [State] NVARCHAR(20) NOT NULL,
    [StartDate] DATETIME2(7) NULL,
    [EndDate] DATETIME2(7) NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [FK_Sprints_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [Projects] ([Id]) ON DELETE CASCADE
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[Sprints]') AND name = N'IX_Sprints_ProjectId_State')
CREATE INDEX [IX_Sprints_ProjectId_State] ON [dbo].[Sprints] ([ProjectId], [State]);
