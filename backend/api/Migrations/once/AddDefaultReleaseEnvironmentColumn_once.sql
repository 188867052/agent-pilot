-- AP-264：项目设置新增「默认 release 环境」列（项目级配置，供 release 工单与发布流程默认使用）。
-- 背景：AP-270 拆 schema 后 SharedKit 1.1.0 的 SchemaSynchronizer 只识别 dbo、已关闭自动对齐，
--       结构变更统一由 once 幂等脚本负责（同时 Tables/Projects.sql 已补同名列供全新安装使用）。
-- 幂等闸门：列已存在则跳过，重复执行不报错、不改数据；存量项目保持 NULL（未设置）。
IF COL_LENGTH(N'[projects].[Projects]', N'DefaultReleaseEnvironment') IS NULL
    ALTER TABLE [projects].[Projects] ADD [DefaultReleaseEnvironment] NVARCHAR(64) NULL;
