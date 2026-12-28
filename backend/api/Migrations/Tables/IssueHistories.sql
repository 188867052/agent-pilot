IF OBJECT_ID(N'[issues].[IssueHistories]', N'U') IS NULL
CREATE TABLE [issues].[IssueHistories] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_IssueHistories] PRIMARY KEY,
    [IssueId] INT NOT NULL,
    [ActorId] INT NOT NULL,
    [Field] NVARCHAR(64) NOT NULL,
    [FieldLabel] NVARCHAR(64) NOT NULL,
    [OldValue] NVARCHAR(MAX) NULL,
    [NewValue] NVARCHAR(MAX) NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [FK_IssueHistories_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [issues].[Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_IssueHistories_Users_ActorId]
        FOREIGN KEY ([ActorId]) REFERENCES [auth].[Users] ([Id]) ON DELETE NO ACTION
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[issues].[IssueHistories]') AND name = N'IX_IssueHistories_IssueId_Id')
CREATE INDEX [IX_IssueHistories_IssueId_Id] ON [issues].[IssueHistories] ([IssueId], [Id]);
-- AP-167：变更历史按「时间倒序 + Id 倒序」分页，这条索引让筛选与排序都能走索引，不必把某个工单的全部历史取出来再排序。
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[issues].[IssueHistories]') AND name = N'IX_IssueHistories_IssueId_CreatedAtUtc_Id')
CREATE INDEX [IX_IssueHistories_IssueId_CreatedAtUtc_Id] ON [issues].[IssueHistories] ([IssueId], [CreatedAtUtc], [Id]);
