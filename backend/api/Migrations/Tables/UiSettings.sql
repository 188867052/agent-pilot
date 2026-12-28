-- AP-253：界面展示配置表（原浏览器 localStorage 中的全局/个人配置落库）。
-- ScopeKey：全局配置固定为 'global'（所有用户共享），个人配置为 'user:{userId}'。
IF OBJECT_ID(N'[system].[UiSettings]', N'U') IS NULL
CREATE TABLE [system].[UiSettings] (
    [ScopeKey] NVARCHAR(64) NOT NULL,
    [Key] NVARCHAR(64) NOT NULL,
    [Value] NVARCHAR(MAX) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NOT NULL,
    [UpdatedBy] NVARCHAR(120) NULL,
    CONSTRAINT [PK_UiSettings] PRIMARY KEY ([ScopeKey], [Key])
);
