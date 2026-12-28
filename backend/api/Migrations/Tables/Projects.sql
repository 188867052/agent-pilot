IF OBJECT_ID(N'[projects].[Projects]', N'U') IS NULL
CREATE TABLE [projects].[Projects] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Projects] PRIMARY KEY,
    [Key] NVARCHAR(64) NOT NULL,
    [Name] NVARCHAR(120) NOT NULL,
    [Description] NVARCHAR(MAX) NULL,
    [LeadUserId] INT NULL,
    [AutoMergeAndDeploy] BIT NOT NULL DEFAULT (1),
    [SortOrder] INT NOT NULL DEFAULT (0),
    [CreatedAtUtc] DATETIME2(7) NOT NULL,
    CONSTRAINT [FK_Projects_Users_LeadUserId]
        FOREIGN KEY ([LeadUserId]) REFERENCES [auth].[Users] ([Id]) ON DELETE SET NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[projects].[Projects]') AND name = N'IX_Projects_Key')
CREATE UNIQUE INDEX [IX_Projects_Key] ON [projects].[Projects] ([Key]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[projects].[Projects]') AND name = N'IX_Projects_LeadUserId')
CREATE INDEX [IX_Projects_LeadUserId] ON [projects].[Projects] ([LeadUserId]);
