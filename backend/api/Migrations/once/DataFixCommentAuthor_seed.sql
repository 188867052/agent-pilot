-- JIRA-21 数据修复：把陈晓（admin@jira.local）发布的所有评论改挂到 Agent（agent@sso.com）。
-- 每次启动幂等执行：已迁移的评论不会被再次改动，之后新建的陈晓评论会在下次启动时迁移。
-- 依赖 DemoAccounts_seed.sql 先建好两个账号，因此放在种子顺序的末尾。

UPDATE [Comments]
SET [AuthorId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'agent@sso.com')
WHERE [AuthorId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'agent@sso.com');
