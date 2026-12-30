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

CREATE INDEX [IX_Comments_IssueId_Id] ON [issues].[Comments] ([IssueId], [Id]);

-- AP-322：置顶字段包含在建表 DDL 中。


-- AP-322：置顶评论排序索引（置顶优先 + 时间）。
CREATE INDEX [IX_Comments_IssueId_Pinned_CreatedAt] ON [issues].[Comments] ([IssueId], [IsPinned] DESC, [CreatedAtUtc], [Id]);
