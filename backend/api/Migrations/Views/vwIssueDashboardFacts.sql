-- AP-317：预连接 BoardColumns 暴露 Category，替代 DashboardService / SprintService
-- 在 EF 投影与 GROUP BY 中反复生成的列类别关联子查询。
CREATE OR ALTER VIEW [dbo].[vwIssueDashboardFacts] AS
SELECT
    i.[Id] AS [IssueId],
    i.[ProjectId],
    i.[ColumnId],
    c.[Category] AS [ColumnCategory],
    i.[Type],
    i.[Priority],
    i.[AssigneeId],
    i.[SprintId],
    COALESCE(i.[StoryPoints], 0) AS [StoryPoints],
    i.[CreatedAtUtc]
FROM [issues].[Issues] i
LEFT JOIN [projects].[BoardColumns] c ON c.[Id] = i.[ColumnId];
