-- AP-261：WorkBuddy 开放平台对接配置与 OAuth 令牌（单行表，Id 固定为 1）。
IF OBJECT_ID(N'[automation].[WorkBuddyIntegrations]', N'U') IS NULL
CREATE TABLE [automation].[WorkBuddyIntegrations] (
    [Id] INT NOT NULL CONSTRAINT [PK_WorkBuddyIntegrations] PRIMARY KEY,
    [ClientId] NVARCHAR(200) NOT NULL DEFAULT (N''),
    [ClientSecret] NVARCHAR(500) NOT NULL DEFAULT (N''),
    [RedirectUri] NVARCHAR(500) NOT NULL DEFAULT (N''),
    [AccessToken] NVARCHAR(MAX) NULL,
    [RefreshToken] NVARCHAR(MAX) NULL,
    [TokenExpiresAtUtc] DATETIME2(7) NULL,
    [OpenId] NVARCHAR(100) NULL,
    [OAuthState] NVARCHAR(100) NULL,
    [OAuthStateExpiresAtUtc] DATETIME2(7) NULL,
    [LastError] NVARCHAR(1000) NULL,
    [UpdatedAtUtc] DATETIME2(7) NOT NULL DEFAULT (SYSUTCDATETIME())
);
