-- JIRA-32：项目成员只保留 Agent 与 Admin 两个 SSO 账号。
-- ExtraProjects_seed 每次启动都会按邮箱 upsert 本地演示账号为 Admin，
-- 因此这里在种子末尾按邮箱清理，保证发布后也不会再把本地账号加回项目成员。
-- 幂等：重复执行时已是目标状态，不再改动。
DELETE FROM [ProjectMembers]
WHERE [UserId] NOT IN (
    SELECT [Id] FROM [Users] WHERE [Email] IN (N'admin@sso.com', N'agent@sso.com')
)
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'admin@sso.com')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'agent@sso.com');
