-- AP-326：为既有工单表补充 hotfix 标记列（幂等；表脚本 Issues.sql 已同步）。
IF COL_LENGTH(N'[issues].[Issues]', N'IsHotfix') IS NULL
    ALTER TABLE [issues].[Issues] ADD [IsHotfix] BIT NOT NULL CONSTRAINT [DF_Issues_IsHotfix] DEFAULT (0);
