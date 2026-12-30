IF OBJECT_ID(N'[issues].[Comments]', N'U') IS NULL
CREATE TABLE [issues].[Comments] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Comments] PRIMARY KEY,
    [IssueId] INT NOT NULL,
    [AuthorId] INT NOT NULL,
    [Body] NVARCHAR(MAX) NOT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NULL,
    [IsPinned] BIT NOT NULL CONSTRAINT [DF_Comments_IsPinned] DEFAULT (0),
    [PinnedAtUtc] DATETIME2(7) NULL,
    CONSTRAINT [FK_Comments_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [issues].[Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_Comments_Users_AuthorId]
        FOREIGN KEY ([AuthorId]) REFERENCES [auth].[Users] ([Id]) ON DELETE NO ACTION
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[issues].[Comments]') AND name = N'IX_Comments_IssueId_Id')
CREATE INDEX [IX_Comments_IssueId_Id] ON [issues].[Comments] ([IssueId], [Id]);

-- AP-322：置顶字段（表脚本按启动顺序先于 once 迁移执行，必须在此幂等补列）。
IF COL_LENGTH(N'[issues].[Comments]', N'IsPinned') IS NULL
    ALTER TABLE [issues].[Comments] ADD [IsPinned] BIT NOT NULL CONSTRAINT [DF_Comments_IsPinned] DEFAULT (0);

IF COL_LENGTH(N'[issues].[Comments]', N'PinnedAtUtc') IS NULL
    ALTER TABLE [issues].[Comments] ADD [PinnedAtUtc] DATETIME2(7) NULL;

-- AP-322：置顶评论排序索引（置顶优先 + 时间）。
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[issues].[Comments]') AND name = N'IX_Comments_IssueId_Pinned_CreatedAt')
CREATE INDEX [IX_Comments_IssueId_Pinned_CreatedAt] ON [issues].[Comments] ([IssueId], [IsPinned] DESC, [CreatedAtUtc], [Id]);
