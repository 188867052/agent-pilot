CREATE TABLE [auth].[Users] (
    [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Users] PRIMARY KEY,
    [Email] NVARCHAR(320) NOT NULL,
    [DisplayName] NVARCHAR(120) NOT NULL,
    [PasswordHash] NVARCHAR(256) NOT NULL,
    [AvatarColor] NVARCHAR(16) NOT NULL DEFAULT (N'#2563eb'),
    [IsPlatformAdmin] BIT NOT NULL CONSTRAINT [DF_Users_IsPlatformAdmin] DEFAULT (0),
    [CreatedAtUtc] DATETIME2(7) NOT NULL
);

CREATE UNIQUE INDEX [IX_Users_Email] ON [auth].[Users] ([Email]);
