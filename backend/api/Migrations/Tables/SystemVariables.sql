-- AP-176：通用「系统变量表」（单表 key/value）。所有系统级变量统一存放在本表，不再为每个变量单独建表。
IF OBJECT_ID(N'[dbo].[SystemVariables]', N'U') IS NULL
CREATE TABLE [dbo].[SystemVariables] (
    [Key] NVARCHAR(64) NOT NULL CONSTRAINT [PK_SystemVariables] PRIMARY KEY,
    [Value] NVARCHAR(500) NOT NULL,
    [UpdatedAtUtc] DATETIME2(7) NOT NULL
);
