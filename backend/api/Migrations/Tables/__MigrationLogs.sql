IF OBJECT_ID(N'[dbo].[__MigrationLogs]', N'U') IS NULL
CREATE TABLE [dbo].[__MigrationLogs] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK___MigrationLogs] PRIMARY KEY,
    [BatchId] NVARCHAR(128) NOT NULL DEFAULT (N''),
    [ScriptType] NVARCHAR(32) NOT NULL,
    [Name] NVARCHAR(120) NOT NULL,
    [Checksum] NVARCHAR(MAX) NOT NULL,
    [Status] NVARCHAR(16) NOT NULL,
    [DurationMs] INT NOT NULL DEFAULT (0),
    [Message] NVARCHAR(MAX) NOT NULL DEFAULT (N''),
    [AppliedAt] DATETIME2(7) NOT NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[__MigrationLogs]') AND name = N'IX___MigrationLogs_Once')
CREATE UNIQUE INDEX [IX___MigrationLogs_Once] ON [dbo].[__MigrationLogs] ([Name]) WHERE [ScriptType] = 'Once' AND [Status] = 'Applied';
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[__MigrationLogs]') AND name = N'IX___MigrationLogs_Batch')
CREATE INDEX [IX___MigrationLogs_Batch] ON [dbo].[__MigrationLogs] ([BatchId]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[__MigrationLogs]') AND name = N'IX___MigrationLogs_Type_Status')
CREATE INDEX [IX___MigrationLogs_Type_Status] ON [dbo].[__MigrationLogs] ([ScriptType], [Status]);
