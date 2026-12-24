CREATE TABLE IF NOT EXISTS [IssueHistories] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_IssueHistories] PRIMARY KEY AUTOINCREMENT,
    [IssueId] INTEGER NOT NULL,
    [ActorId] INTEGER NOT NULL,
    [Field] TEXT NOT NULL,
    [FieldLabel] TEXT NOT NULL,
    [OldValue] TEXT NULL,
    [NewValue] TEXT NULL,
    [CreatedAtUtc] TEXT NOT NULL,
    CONSTRAINT [FK_IssueHistories_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_IssueHistories_Users_ActorId]
        FOREIGN KEY ([ActorId]) REFERENCES [Users] ([Id]) ON DELETE RESTRICT
);

CREATE INDEX IF NOT EXISTS [IX_IssueHistories_IssueId_Id] ON [IssueHistories] ([IssueId], [Id]);
-- AP-167：变更历史按「时间倒序 + Id 倒序」分页，这条索引让筛选与排序都能走索引，不必把某个工单的全部历史取出来再排序。
CREATE INDEX IF NOT EXISTS [IX_IssueHistories_IssueId_CreatedAtUtc_Id] ON [IssueHistories] ([IssueId], [CreatedAtUtc], [Id]);
