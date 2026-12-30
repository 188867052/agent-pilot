IF OBJECT_ID(N'[system].[ApiLogs]', N'U') IS NULL
CREATE TABLE [system].[ApiLogs] (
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
    [McpTool] NVARCHAR(80) NULL,
    -- AP-287：调用者身份（认证用户 + MCP 客户端标识）。
    [CallerIdentity] NVARCHAR(200) NULL,
    -- AP-272：按需查看 MCP 请求/响应正文，列表查询不返回大字段。
    [RequestBody] NVARCHAR(MAX) NULL,
    [ResponseBody] NVARCHAR(MAX) NULL
);

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_RequestedAtUnixMs')
CREATE INDEX [IX_ApiLogs_RequestedAtUnixMs] ON [system].[ApiLogs] ([RequestedAtUnixMs]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_DurationMs')
CREATE INDEX [IX_ApiLogs_DurationMs] ON [system].[ApiLogs] ([DurationMs]);
-- AP-318：/api/performance 概览、分位数与按接口统计只读取时间窗口 + 指标列，覆盖索引避免每行回表键查找。
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_Perf_RequestedAt_Cover')
CREATE INDEX [IX_ApiLogs_Perf_RequestedAt_Cover] ON [system].[ApiLogs] ([RequestedAtUnixMs])
    INCLUDE ([Id], [Method], [DurationMs], [Succeeded], [StatusCode], [RequestedAtUtc]);
-- AP-318：慢请求 Top10 按耗时降序驱动扫描，顺序读取前若干条即可凑齐 10 条，避免对 24h 全量行排序并回读大字段。
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_Perf_DurationDesc_IdDesc')
CREATE INDEX [IX_ApiLogs_Perf_DurationDesc_IdDesc] ON [system].[ApiLogs] ([DurationMs] DESC, [Id] DESC)
    INCLUDE ([RequestedAtUnixMs], [Method], [StatusCode], [RequestedAtUtc]);
-- AP-192：不在新增列 [McpTool] 上建索引，避免老库升级时因列尚不存在而启动失败。
-- AP-270：表已按功能模块拆分 schema，SchemaSynchronizer 不再自动对齐，改由幂等 DDL 补齐老库缺失列。
IF COL_LENGTH(N'[system].[ApiLogs]', N'ResponseBytes') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [ResponseBytes] BIGINT NOT NULL DEFAULT (0);
IF COL_LENGTH(N'[system].[ApiLogs]', N'McpMethod') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [McpMethod] NVARCHAR(50) NULL;
IF COL_LENGTH(N'[system].[ApiLogs]', N'McpTool') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [McpTool] NVARCHAR(80) NULL;
IF COL_LENGTH(N'[system].[ApiLogs]', N'CallerIdentity') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [CallerIdentity] NVARCHAR(200) NULL;
IF COL_LENGTH(N'[system].[ApiLogs]', N'RequestBody') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [RequestBody] NVARCHAR(MAX) NULL;
IF COL_LENGTH(N'[system].[ApiLogs]', N'ResponseBody') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [ResponseBody] NVARCHAR(MAX) NULL;
