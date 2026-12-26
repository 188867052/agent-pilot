-- JIRA-6：把报告人仍为陈晓（admin@jira.local）的问题改挂到 Agent（agent@sso.com）。
-- 幂等：只在 Agent 账号存在、且当前报告人仍是陈晓时更新；重复执行不会再改动数据。
UPDATE [Issues]
SET [ReporterId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'agent@sso.com')
WHERE [ReporterId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'agent@sso.com');
