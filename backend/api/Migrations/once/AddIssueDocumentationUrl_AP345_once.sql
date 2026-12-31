-- AP-345：为既有工单表补充工单级需求/总结文档链接（幂等；表脚本 Issues.sql 已同步）。
IF COL_LENGTH(N'[issues].[Issues]', N'DocumentationUrl') IS NULL
    ALTER TABLE [issues].[Issues] ADD [DocumentationUrl] NVARCHAR(2000) NULL;
