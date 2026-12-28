IF OBJECT_ID(N'[issues].[Attachments]', N'U') IS NULL
CREATE TABLE [issues].[Attachments] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Attachments] PRIMARY KEY,
    [IssueId] INT NOT NULL,
    [UploaderId] INT NOT NULL,
    [FileName] NVARCHAR(255) NOT NULL,
    [ContentType] NVARCHAR(120) NOT NULL,
    [SizeBytes] BIGINT NOT NULL,
    [Content] VARBINARY(MAX) NOT NULL,
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [FK_Attachments_Issues_IssueId]
        FOREIGN KEY ([IssueId]) REFERENCES [issues].[Issues] ([Id]) ON DELETE CASCADE,
    CONSTRAINT [FK_Attachments_Users_UploaderId]
        FOREIGN KEY ([UploaderId]) REFERENCES [auth].[Users] ([Id]) ON DELETE NO ACTION
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[issues].[Attachments]') AND name = N'IX_Attachments_IssueId_Id')
CREATE INDEX [IX_Attachments_IssueId_Id] ON [issues].[Attachments] ([IssueId], [Id]);
