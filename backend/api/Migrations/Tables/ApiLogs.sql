IF OBJECT_ID(N'[dbo].[ApiLogs]', N'U') IS NULL
CREATE TABLE [dbo].[ApiLogs] (
    [Id] BIGINT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_ApiLogs] PRIMARY KEY,
    [RequestedAtUtc] DATETIMEOFFSET(7) NOT NULL,
    [RequestedAtUnixMs] BIGINT NOT NULL,
    [Method] NVARCHAR(12) NOT NULL,
    [Path] NVARCHAR(MAX) NOT NULL,
    [QueryString] NVARCHAR(MAX) NULL,
    [RouteTemplate] NVARCHAR(MAX) NULL,
    [StatusCode] INT NOT NULL,
    [DurationMs] BIGINT NOT NULL,
    -- AP-247：响应体字节数，MCP 调用日志展示 response 大小（KB）；老库由 SchemaSynchronizer 自动补列。
    [ResponseBytes] BIGINT NOT NULL DEFAULT (0),
    [Succeeded] BIT NOT NULL,
    -- AP-192：MCP 端点专用列，记录 JSON-RPC 方法与被调用的 MCP 工具名。
    [McpMethod] NVARCHAR(50) NULL,
    [McpTool] NVARCHAR(80) NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[ApiLogs]') AND name = N'IX_ApiLogs_RequestedAtUnixMs')
CREATE INDEX [IX_ApiLogs_RequestedAtUnixMs] ON [dbo].[ApiLogs] ([RequestedAtUnixMs]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[dbo].[ApiLogs]') AND name = N'IX_ApiLogs_DurationMs')
CREATE INDEX [IX_ApiLogs_DurationMs] ON [dbo].[ApiLogs] ([DurationMs]);
-- AP-192：不在新增列 [McpTool] 上建索引。表脚本会被逐字执行，且执行时机早于
-- SchemaSynchronizer 补列，老库上列还不存在，建索引会让服务启动即失败。
