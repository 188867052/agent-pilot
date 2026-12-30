-- AP-348：评论 Agent 已读回执（存量库幂等创建）。
IF OBJECT_ID(N'[automation].[AgentCommentReads]', N'U') IS NULL
BEGIN
    CREATE TABLE [automation].[AgentCommentReads] (
        [CommentId] INT NOT NULL,
        [AgentName] NVARCHAR(120) NOT NULL,
        [ReadAtUtc] DATETIME2(7) NOT NULL,
        CONSTRAINT [PK_AgentCommentReads] PRIMARY KEY ([CommentId], [AgentName]),
        CONSTRAINT [FK_AgentCommentReads_Comments_CommentId]
            FOREIGN KEY ([CommentId]) REFERENCES [issues].[Comments] ([Id]) ON DELETE CASCADE
    );
END;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[automation].[AgentCommentReads]') AND name = N'IX_AgentCommentReads_AgentName')
    CREATE INDEX [IX_AgentCommentReads_AgentName] ON [automation].[AgentCommentReads] ([AgentName]);
