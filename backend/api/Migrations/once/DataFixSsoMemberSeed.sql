-- JIRA-20 数据修复：SSO 来源的非管理员成员不保留，只留 Agent 与管理员。
-- 每次启动幂等执行：删除 SSO 邮箱账号在项目中以 Member 角色存在的成员关系；
-- 手工添加的其他角色（Admin）和本地账号成员不受影响。
-- 放在种子顺序末尾，避免早于账号/项目种子执行时误判。

DELETE FROM [ProjectMembers]
WHERE [Role] = N'Member'
  AND [UserId] IN (SELECT [Id] FROM [Users] WHERE [Email] LIKE N'%@sso.com');
