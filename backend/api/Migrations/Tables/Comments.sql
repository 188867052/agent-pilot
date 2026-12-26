IF OBJECT_ID(N'[dbo].[Comments]', N'U') IS NULL
CREATE TABLE [dbo].[Comments] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Comments] PRIMARY KEY,
    [IssueId] INT NOT NULL,
    [AuthorId] INT NOT NULL,
    [Body] NVARCHAR(MAX) NOT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NULL,
    CONSTRAINT [FK_Comments_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_Comments_Users_AuthorId]
        FOREIGN KEY ([AuthorId]) REFERENCES [Users] ([Id]) ON DELETE NO ACTION
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[Comments]') AND name = N'IX_Comments_IssueId_Id')
CREATE INDEX [IX_Comments_IssueId_Id] ON [dbo].[Comments] ([IssueId], [Id]);
