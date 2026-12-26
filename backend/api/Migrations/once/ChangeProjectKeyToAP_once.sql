-- JIRA-53 返工：issue 链接与编号前缀统一改为 AP（/p/issues/AP-53）。
-- 仅改项目 Key，不动项目名称、描述、列、issue 编号与关联关系；幂等。
UPDATE [Projects]
SET [Key] = N'AP'
WHERE [Key] = N'JIRA';
