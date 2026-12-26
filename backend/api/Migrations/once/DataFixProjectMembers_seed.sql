-- JIRA-20 收尾修复：项目成员只保留 Agent 与管理员（即角色为 Admin 的成员）。
-- 删除所有 Member 角色的成员关系（含本地账号 maya/leo/kai/admin@jira.local 等），
-- 只保留 admin@sso.com 与 agent@sso.com 等 Admin 角色成员。
-- 幂等：重复执行时已无 Member 成员，不再改动。放在种子顺序末尾。

DELETE FROM [ProjectMembers]
WHERE [Role] = N'Member';
