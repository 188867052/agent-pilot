IF OBJECT_ID(N'[projects].[BoardColumns]', N'U') IS NULL
CREATE TABLE [projects].[BoardColumns] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_BoardColumns] PRIMARY KEY,
    [ProjectId] INT NOT NULL,
    [Name] NVARCHAR(120) NOT NULL,
    [Category] NVARCHAR(20) NOT NULL,
    [SortOrder] INT NOT NULL DEFAULT (0),
    [WipLimit] INT NULL,
    CONSTRAINT [FK_BoardColumns_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [projects].[Projects] ([Id]) ON DELETE CASCADE
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[projects].[BoardColumns]') AND name = N'IX_BoardColumns_ProjectId_SortOrder')
CREATE INDEX [IX_BoardColumns_ProjectId_SortOrder] ON [projects].[BoardColumns] ([ProjectId], [SortOrder]);
