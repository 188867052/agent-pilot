-- AP-296：MCP 请求/响应正文单独存表，ApiLogs 主表只保留轻量统计与检索字段。
-- 不建外键约束：清理由 ApiLogService / 保留期任务显式先删 payload 再删主表，避免迁移顺序与历史孤儿行阻塞。
IF OBJECT_ID(N'[system].[ApiLogPayloads]', N'U') IS NULL
CREATE TABLE [system].[ApiLogPayloads] (
    [ApiLogId] BIGINT NOT NULL CONSTRAINT [PK_ApiLogPayloads] PRIMARY KEY,
    [RequestBody] NVARCHAR(MAX) NULL,
    [ResponseBody] NVARCHAR(MAX) NULL
);
