CREATE TABLE [issues].[Issues] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Issues] PRIMARY KEY,
    [ProjectId] INT NOT NULL,
    [Number] INT NOT NULL,
    [Title] NVARCHAR(255) NOT NULL,
    [Description] NVARCHAR(MAX) NULL,
    [Type] NVARCHAR(16) NOT NULL,
    [Priority] NVARCHAR(16) NOT NULL,
    [ColumnId] INT NOT NULL,
    [SprintId] INT NULL,
    [AssigneeId] INT NULL,
    [ReporterId] INT NOT NULL,
    [Rank] FLOAT NOT NULL DEFAULT (0),
    [StoryPoints] INT NULL,
    [DueDate] DATETIME2(7) NULL,
    [AutoExecute] BIT NOT NULL DEFAULT (1),
    [IsHotfix] BIT NOT NULL CONSTRAINT [DF_Issues_IsHotfix] DEFAULT (0),
    [DocumentationUrl] NVARCHAR(2000) NULL,
    [RequirementDocument] NVARCHAR(MAX) NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NOT NULL,
    [CompletedAtUtc] DATETIME2(7) NULL,
    CONSTRAINT [FK_Issues_Projects_ProjectId]
        FOREIGN KEY ([ProjectId]) REFERENCES [projects].[Projects] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_Issues_BoardColumns_ColumnId]
        FOREIGN KEY ([ColumnId]) REFERENCES [projects].[BoardColumns] ([Id]) ON DELETE NO ACTION,
    -- SQL Server 不允许从 Projects 到 Issues 的多重级联路径；
    -- 删除迭代时由 EF Core 的 SetNull 行为先清空 Issue.SprintId。
    CONSTRAINT [FK_Issues_Sprints_SprintId]
        FOREIGN KEY ([SprintId]) REFERENCES [projects].[Sprints] ([Id]) ON DELETE NO ACTION,
    CONSTRAINT [FK_Issues_Users_AssigneeId]
        FOREIGN KEY ([AssigneeId]) REFERENCES [auth].[Users] ([Id]) ON DELETE SET NULL,
    CONSTRAINT [FK_Issues_Users_ReporterId]
        FOREIGN KEY ([ReporterId]) REFERENCES [auth].[Users] ([Id]) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX [IX_Issues_ProjectId_Number] ON [issues].[Issues] ([ProjectId], [Number]);
CREATE INDEX [IX_Issues_ColumnId_Rank] ON [issues].[Issues] ([ColumnId], [Rank]);
CREATE INDEX [IX_Issues_SprintId] ON [issues].[Issues] ([SprintId]);
CREATE INDEX [IX_Issues_AssigneeId] ON [issues].[Issues] ([AssigneeId]);

-- AP-326：hotfix 标记列包含在建表 DDL 中。
