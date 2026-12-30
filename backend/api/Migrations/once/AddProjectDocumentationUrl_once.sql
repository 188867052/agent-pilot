-- AP-345：存量项目增加文档链接字段。
IF COL_LENGTH(N'[projects].[Projects]', N'DocumentationUrl') IS NULL
    ALTER TABLE [projects].[Projects] ADD [DocumentationUrl] NVARCHAR(2000) NULL;
