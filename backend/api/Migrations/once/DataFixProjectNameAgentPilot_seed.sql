-- JIRA-53: 项目名称改为 Agent Pilot；所有对应的链接、文字同步更新。
-- 幂等：仅当 Key=N'JIRA' 且 Name 仍是旧值 N'Jira'（或空）时改为 N'Agent Pilot'；
-- 已人工改过的名称与项目描述（例如仓库链接）均不覆盖，重复执行不再变化。
UPDATE [Projects]
SET [Name] = N'Agent Pilot'
WHERE [Key] = N'JIRA'
  AND ([Name] IS NULL OR [Name] = N'Jira' OR LEN(TRIM([Name])) = 0);
