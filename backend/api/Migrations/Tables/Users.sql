IF OBJECT_ID(N'[auth].[Users]', N'U') IS NULL
CREATE TABLE [auth].[Users] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Users] PRIMARY KEY,
    [Email] NVARCHAR(320) NOT NULL,
    [DisplayName] NVARCHAR(120) NOT NULL,
    [PasswordHash] NVARCHAR(256) NOT NULL,
    [AvatarColor] NVARCHAR(16) NOT NULL DEFAULT (N'#2563eb'),
    [CreatedAtUtc] DATETIME2(7) NOT NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[auth].[Users]') AND name = N'IX_Users_Email')
CREATE UNIQUE INDEX [IX_Users_Email] ON [auth].[Users] ([Email]);
