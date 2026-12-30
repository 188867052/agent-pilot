-- AP-341：Tables 只保留纯 CREATE；存量 ApiLogs 的兼容补列统一放 once。
IF COL_LENGTH(N'[system].[ApiLogs]', N'McpMethod') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [McpMethod] NVARCHAR(50) NULL;

IF COL_LENGTH(N'[system].[ApiLogs]', N'McpTool') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [McpTool] NVARCHAR(80) NULL;
