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
    [ResponseBody] NVARCHAR(MAX) NULL,
    -- AP-330：路由路径持久化计算列（口径 = /api/performance 输出 COALESCE(RouteTemplate, Path)）。
    -- 原因：Path / RouteTemplate 是 NVARCHAR(MAX) LOB 列，无法被覆盖索引包含；/api/performance 在线上
    -- 120k 行/24h 时因逐行键查找回表读取这两列，单次查询 36 万逻辑读、耗时 2.7 s。把路由路径固化为
    -- 400 字符内的持久化计算列后，覆盖索引可直接包含它，时间窗口聚合全程不回表。
    -- 注：依赖该列的索引要求连接 QUOTED_IDENTIFIER ON（SqlClient / EF Core 默认开启）。
    [RoutePath] AS (CAST(COALESCE([RouteTemplate], [Path]) AS NVARCHAR(400))) PERSISTED
);

-- AP-330：老库补列（须在依赖它的索引创建之前执行；持久化计算列会回填全部存量行）。
IF COL_LENGTH(N'[system].[ApiLogs]', N'RoutePath') IS NULL
    ALTER TABLE [system].[ApiLogs] ADD [RoutePath] AS (CAST(COALESCE([RouteTemplate], [Path]) AS NVARCHAR(400))) PERSISTED;

IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_RequestedAtUnixMs')
CREATE INDEX [IX_ApiLogs_RequestedAtUnixMs] ON [system].[ApiLogs] ([RequestedAtUnixMs]);
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_DurationMs')
CREATE INDEX [IX_ApiLogs_DurationMs] ON [system].[ApiLogs] ([DurationMs]);
-- AP-318：/api/performance 概览、分位数与按接口统计只读取时间窗口 + 指标列，覆盖索引避免每行回表键查找。
-- AP-330：INCLUDE 增补 [RoutePath]，让按接口聚合与 Top10 的结果列也走覆盖索引（老库由下方分支重建）。
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_Perf_RequestedAt_Cover')
CREATE INDEX [IX_ApiLogs_Perf_RequestedAt_Cover] ON [system].[ApiLogs] ([RequestedAtUnixMs])
    INCLUDE ([Id], [Method], [DurationMs], [Succeeded], [StatusCode], [RequestedAtUtc], [RoutePath]);
ELSE IF NOT EXISTS (
    SELECT 1 FROM sys.index_columns ic
    INNER JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE ic.object_id = OBJECT_ID(N'[system].[ApiLogs]')
      AND ic.index_id = INDEXPROPERTY(OBJECT_ID(N'[system].[ApiLogs]'), N'IX_ApiLogs_Perf_RequestedAt_Cover', N'IndexId')
      AND c.name = N'RoutePath')
BEGIN
    DROP INDEX [IX_ApiLogs_Perf_RequestedAt_Cover] ON [system].[ApiLogs];
    CREATE INDEX [IX_ApiLogs_Perf_RequestedAt_Cover] ON [system].[ApiLogs] ([RequestedAtUnixMs])
        INCLUDE ([Id], [Method], [DurationMs], [Succeeded], [StatusCode], [RequestedAtUtc], [RoutePath]);
END
-- AP-318：慢请求 Top10 按耗时降序驱动扫描，顺序读取前若干条即可凑齐 10 条，避免对 24h 全量行排序并回读大字段。
-- AP-330：INCLUDE 增补 [RoutePath]，Top10 输出路径不再逐行键查找。
IF NOT EXISTS (SELECT 1 FROM sys.indexes WHERE object_id = OBJECT_ID(N'[system].[ApiLogs]') AND name = N'IX_ApiLogs_Perf_DurationDesc_IdDesc')
CREATE INDEX [IX_ApiLogs_Perf_DurationDesc_IdDesc] ON [system].[ApiLogs] ([DurationMs] DESC, [Id] DESC)
    INCLUDE ([RequestedAtUnixMs], [Method], [StatusCode], [RequestedAtUtc], [RoutePath]);
ELSE IF NOT EXISTS (
    SELECT 1 FROM sys.index_columns ic
    INNER JOIN sys.columns c ON c.object_id = ic.object_id AND c.column_id = ic.column_id
    WHERE ic.object_id = OBJECT_ID(N'[system].[ApiLogs]')
      AND ic.index_id = INDEXPROPERTY(OBJECT_ID(N'[system].[ApiLogs]'), N'IX_ApiLogs_Perf_DurationDesc_IdDesc', N'IndexId')
      AND c.name = N'RoutePath')
BEGIN
    DROP INDEX [IX_ApiLogs_Perf_DurationDesc_IdDesc] ON [system].[ApiLogs];
    CREATE INDEX [IX_ApiLogs_Perf_DurationDesc_IdDesc] ON [system].[ApiLogs] ([DurationMs] DESC, [Id] DESC)
        INCLUDE ([RequestedAtUnixMs], [Method], [StatusCode], [RequestedAtUtc], [RoutePath]);
END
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
