CREATE TABLE IF NOT EXISTS [ApiLogs] (
    [Id] INTEGER NOT NULL CONSTRAINT [PK_ApiLogs] PRIMARY KEY AUTOINCREMENT,
    [RequestedAtUtc] TEXT NOT NULL,
    [RequestedAtUnixMs] INTEGER NOT NULL,
    [Method] TEXT NOT NULL,
    [Path] TEXT NOT NULL,
    [QueryString] TEXT NULL,
    [RouteTemplate] TEXT NULL,
    [StatusCode] INTEGER NOT NULL,
    [DurationMs] INTEGER NOT NULL,
    [Succeeded] INTEGER NOT NULL,
    -- AP-192：MCP 端点专用列，记录 JSON-RPC 方法与被调用的 MCP 工具名。
    [McpMethod] TEXT NULL,
    [McpTool] TEXT NULL
);

CREATE INDEX IF NOT EXISTS [IX_ApiLogs_RequestedAtUnixMs] ON [ApiLogs] ([RequestedAtUnixMs]);
CREATE INDEX IF NOT EXISTS [IX_ApiLogs_DurationMs] ON [ApiLogs] ([DurationMs]);
-- AP-192：不在新增列 [McpTool] 上建索引。表脚本会被逐字执行，且执行时机早于
-- SchemaSynchronizer 补列，老库上列还不存在，建索引会让服务启动即失败。
