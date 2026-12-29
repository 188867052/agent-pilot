-- AP-266：Release 日志新增「环境」列与对应的 release 工单编号列。
-- 幂等闸门：列已存在则跳过，重复执行不报错、不改数据；存量发布记录保持 NULL（环境未记录 / 未关联 release 工单）。
IF COL_LENGTH(N'[release].[ReleaseLogs]', N'Environment') IS NULL
    ALTER TABLE [release].[ReleaseLogs] ADD [Environment] NVARCHAR(64) NULL;
IF COL_LENGTH(N'[release].[ReleaseLogs]', N'ReleaseTicketKey') IS NULL
    ALTER TABLE [release].[ReleaseLogs] ADD [ReleaseTicketKey] NVARCHAR(64) NULL;
