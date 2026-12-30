CREATE TABLE [automation].[AgentCommentReads] (
    [CommentId] INT NOT NULL,
    [AgentName] NVARCHAR(120) NOT NULL,
    [ReadAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [PK_AgentCommentReads] PRIMARY KEY ([CommentId], [AgentName]),
    CONSTRAINT [FK_AgentCommentReads_Comments_CommentId]
        FOREIGN KEY ([CommentId]) REFERENCES [issues].[Comments] ([Id]) ON DELETE CASCADE
);

CREATE INDEX [IX_AgentCommentReads_AgentName] ON [automation].[AgentCommentReads] ([AgentName]);
