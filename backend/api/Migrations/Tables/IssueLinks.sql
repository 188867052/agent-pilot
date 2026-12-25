IF OBJECT_ID(N'[dbo].[IssueLinks]', N'U') IS NULL
CREATE TABLE [dbo].[IssueLinks] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_IssueLinks] PRIMARY KEY,
    [IssueId] INT NOT NULL,
    [RelatedIssueId] INT NOT NULL,
    [CreatedById] INT NOT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [CK_IssueLinks_NotSelf] CHECK ([IssueId] <> [RelatedIssueId]),
    CONSTRAINT [FK_IssueLinks_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_IssueLinks_Issues_RelatedIssueId]
        FOREIGN KEY ([RelatedIssueId]) REFERENCES [Issues] ([Id]) ON DELETE NO ACTION,
    CONSTRAINT [FK_IssueLinks_Users_CreatedById]
        FOREIGN KEY ([CreatedById]) REFERENCES [Users] ([Id]) ON DELETE NO ACTION
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[IssueLinks]') AND name = N'IX_IssueLinks_IssueId_RelatedIssueId')
CREATE UNIQUE INDEX [IX_IssueLinks_IssueId_RelatedIssueId] ON [dbo].[IssueLinks] ([IssueId], [RelatedIssueId]);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[IssueLinks]') AND name = N'IX_IssueLinks_RelatedIssueId')
CREATE INDEX [IX_IssueLinks_RelatedIssueId] ON [dbo].[IssueLinks] ([RelatedIssueId]);
