-- JIRA-21 追加需求：把 542153354@qq.com 的数据统一归并到 Admin（admin@sso.com）。
-- 幂等：两个账号都存在时才执行；已迁移的数据重复执行不会变化。
-- admin@sso.com 已是所有项目的 Admin，因此 QQ 账号的成员关系直接删除，不做 UPDATE（避免主键冲突）。
-- 用户行本身保留，避免误删历史；引用全部改挂到 Admin。

UPDATE [Comments]
SET [AuthorId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@sso.com')
WHERE [AuthorId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'542153354@qq.com')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'admin@sso.com');

UPDATE [Issues]
SET [AssigneeId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@sso.com')
WHERE [AssigneeId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'542153354@qq.com')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'admin@sso.com');

UPDATE [Issues]
SET [ReporterId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@sso.com')
WHERE [ReporterId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'542153354@qq.com')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'admin@sso.com');

UPDATE [Projects]
SET [LeadUserId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@sso.com')
WHERE [LeadUserId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'542153354@qq.com')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'admin@sso.com');

DELETE FROM [ProjectMembers]
WHERE [UserId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'542153354@qq.com')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'admin@sso.com');
