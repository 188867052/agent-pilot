-- JIRA-57: 仪表盘未显示进行中的迭代，是因为 JIRA 项目没有任何迭代。
-- 幂等：仅当 JIRA 项目尚无 Active 迭代时补一个进行中的迭代；已存在则不重复创建。
INSERT INTO [Sprints] ([ProjectId], [Name], [Goal], [State], [StartDate], [EndDate], [CreatedAtUtc])
SELECT project.[Id],
       N'Sprint 1 · Agent Pilot',
       N'Agent Pilot 项目迭代与缺陷跟踪。',
       N'Active',
       CAST(SYSUTCDATETIME() AS DATE),
       DATEADD(day, 14, CAST(SYSUTCDATETIME() AS DATE)),
       SYSUTCDATETIME()
FROM [Projects] project
WHERE project.[Key] = N'JIRA'
  AND NOT EXISTS (
      SELECT 1 FROM [Sprints] sprint
      WHERE sprint.[ProjectId] = project.[Id] AND sprint.[State] = N'Active');
