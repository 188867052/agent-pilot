-- JIRA-21 收尾修复：把该 issue 下由陈晓（admin@jira.local，自动化脚本误用此账号）
-- 发布的三行收尾 comment 改挂到 Agent（agent@sso.com）。
-- 幂等：重复执行时已改为 Agent 的评论不会再被改动；仅命中该 issue 且作者仍为陈晓的评论。

UPDATE [Comments]
SET [AuthorId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'agent@sso.com')
WHERE [IssueId] = (
    SELECT i.[Id] FROM [Issues] i
    JOIN [Projects] p ON i.[ProjectId] = p.[Id]
    WHERE p.[Key] = N'JIRA' AND i.[Number] = 21
)
  AND [AuthorId] = (SELECT [Id] FROM [Users] WHERE [Email] = N'admin@jira.local')
  AND EXISTS (SELECT 1 FROM [Users] WHERE [Email] = N'agent@sso.com');
