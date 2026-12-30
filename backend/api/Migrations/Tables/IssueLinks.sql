CREATE TABLE [issues].[IssueLinks] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_IssueLinks] PRIMARY KEY,
    [IssueId] INT NOT NULL,
    [RelatedIssueId] INT NOT NULL,
    [CreatedById] INT NOT NULL,
    [LinkType] NVARCHAR(32) NOT NULL DEFAULT (N'Related'),
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [CK_IssueLinks_NotSelf] CHECK ([IssueId] <> [RelatedIssueId]),
    CONSTRAINT [FK_IssueLinks_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [issues].[Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_IssueLinks_Issues_RelatedIssueId]
        FOREIGN KEY ([RelatedIssueId]) REFERENCES [issues].[Issues] ([Id]) ON DELETE NO ACTION,
    CONSTRAINT [FK_IssueLinks_Users_CreatedById]
        FOREIGN KEY ([CreatedById]) REFERENCES [auth].[Users] ([Id]) ON DELETE NO ACTION
);

CREATE UNIQUE INDEX [IX_IssueLinks_IssueId_RelatedIssueId] ON [issues].[IssueLinks] ([IssueId], [RelatedIssueId]);

CREATE INDEX [IX_IssueLinks_RelatedIssueId] ON [issues].[IssueLinks] ([RelatedIssueId]);

-- AP-321：相关工单关联类型（Related / Dependency「依赖」）。
