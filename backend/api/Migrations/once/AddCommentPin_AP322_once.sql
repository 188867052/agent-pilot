-- AP-322：为既有评论表补充置顶字段（幂等）。
IF COL_LENGTH(N'[issues].[Comments]', N'IsPinned') IS NULL
    ALTER TABLE [issues].[Comments] ADD [IsPinned] BIT NOT NULL CONSTRAINT [DF_Comments_IsPinned] DEFAULT (0);

IF COL_LENGTH(N'[issues].[Comments]', N'PinnedAtUtc') IS NULL
    ALTER TABLE [issues].[Comments] ADD [PinnedAtUtc] DATETIME2(7) NULL;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[issues].[Comments]') AND name = N'IX_Comments_IssueId_Pinned_CreatedAt')
CREATE INDEX [IX_Comments_IssueId_Pinned_CreatedAt] ON [issues].[Comments] ([IssueId], [IsPinned] DESC, [CreatedAtUtc], [Id]);
