-- AP-316：业务指标「Agent 处理成功率与耗时趋势」查询专用存储过程。
-- 迁移自 BusinessMetricsService 内联 SQL，SQL 统一收敛到 Migrations/StoredProcedures 评审，
-- 由 deploy 前 SpLint 与启动时 SharedKit StoredProcedureRunner 双重校验。
CREATE OR ALTER PROCEDURE [dbo].[spBusinessMetrics_GetAgentTrend]
    @FromUtc    DATETIME2,
    @ProjectKey NVARCHAR(50) = N''
AS
BEGIN
    SET NOCOUNT ON;

    SELECT CONVERT(char(10), a.[FinishedAtUtc], 23) AS [Date],
           COUNT(*) AS TotalRuns,
           SUM(CASE WHEN c.[Category] IN (N'PendingRelease', N'Testing', N'PendingReview', N'Closed') THEN 1 ELSE 0 END) AS SuccessRuns,
           AVG(CASE WHEN a.[FinishedAtUtc] > a.[StartedAtUtc]
                    THEN CAST(DATEDIFF_BIG(MILLISECOND, a.[StartedAtUtc], a.[FinishedAtUtc]) AS FLOAT) / 60000.0
                    ELSE 0.0 END) AS AverageMinutes
    FROM [automation].[AgentActivityLogs] a
    INNER JOIN [projects].[Projects] p ON p.[Name] = a.[ProjectName]
    LEFT JOIN [issues].[Issues] i ON i.[ProjectId] = p.[Id]
         AND a.[IssueKey] = p.[Key] + N'-' + CAST(i.[Number] AS NVARCHAR(20))
    LEFT JOIN [projects].[BoardColumns] c ON c.[Id] = i.[ColumnId]
    WHERE a.[FinishedAtUtc] >= @FromUtc
      AND (@ProjectKey = N'' OR p.[Key] = @ProjectKey)
    GROUP BY CONVERT(char(10), a.[FinishedAtUtc], 23)
    ORDER BY [Date]
END
