-- JIRA-57: 仪表盘未显示进行中的迭代，是因为 JIRA 项目没有任何迭代。
-- 幂等：仅当 JIRA 项目尚无 Active 迭代时补一个进行中的迭代；已存在则不重复创建。
INSERT INTO [Sprints] ([ProjectId], [Name], [Goal], [State], [StartDate], [EndDate], [CreatedAtUtc])
SELECT project.[Id],
       'Sprint 1 · Agent Pilot',
       'Agent Pilot 项目迭代与缺陷跟踪。',
       'Active',
       date('now'),
       date('now', '+14 days'),
       datetime('now')
FROM [Projects] project
WHERE project.[Key] = 'JIRA'
  AND NOT EXISTS (
      SELECT 1 FROM [Sprints] sprint
      WHERE sprint.[ProjectId] = project.[Id] AND sprint.[State] = 'Active');
