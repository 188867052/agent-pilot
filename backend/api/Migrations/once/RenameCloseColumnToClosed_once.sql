-- JIRA-58: 工作流列名统一改名为 Closed（仅改显示名，Category 仍为 Closed）。
-- 幂等：只命中旧名称 Close，重复执行不再变化；不影响用户自定义列。
UPDATE [BoardColumns]
SET [Name] = N'Closed'
WHERE [Name] = N'Close';
