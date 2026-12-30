-- AP-316：业务指标「工单状态停留时长」查询专用存储过程。
-- 迁移自 BusinessMetricsService 内联 SQL，SQL 统一收敛到 Migrations/StoredProcedures 评审，
-- 由 deploy 前 SpLint 与启动时 SharedKit StoredProcedureRunner 双重校验。
CREATE OR ALTER PROCEDURE [dbo].[spBusinessMetrics_GetStatusDwell]
    @FromUtc    DATETIME2,
    @ProjectKey NVARCHAR(50) = N''
AS
BEGIN
    SET NOCOUNT ON;

    WITH transitions AS (
        SELECT h.[IssueId] AS IssueId,
               h.[NewValue] AS Status,
               h.[CreatedAtUtc] AS EnteredAt,
               LEAD(h.[CreatedAtUtc]) OVER (PARTITION BY h.[IssueId] ORDER BY h.[CreatedAtUtc], h.[Id]) AS NextAt
        FROM [issues].[IssueHistories] h
        INNER JOIN [issues].[Issues] i ON i.[Id] = h.[IssueId]
        INNER JOIN [projects].[Projects] p ON p.[Id] = i.[ProjectId]
        WHERE h.[Field] = N'columnId'
          AND h.[CreatedAtUtc] >= @FromUtc
          AND (@ProjectKey = N'' OR p.[Key] = @ProjectKey)
          AND h.[NewValue] IS NOT NULL
    ),
    dwell AS (
        SELECT Status,
               CASE WHEN COALESCE(NextAt, SYSUTCDATETIME()) < EnteredAt THEN 0.0
                    ELSE DATEDIFF_BIG(MILLISECOND, EnteredAt, COALESCE(NextAt, SYSUTCDATETIME())) END AS Ms
        FROM transitions
    )
    SELECT DISTINCT
           Status,
           COUNT(*) OVER (PARTITION BY Status) AS SampleCount,
           AVG(CAST(Ms AS FLOAT)) OVER (PARTITION BY Status) / 3600000.0 AS AverageHours,
           PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY CAST(Ms AS FLOAT)) OVER (PARTITION BY Status) / 3600000.0 AS P50Hours,
           PERCENTILE_CONT(0.9) WITHIN GROUP (ORDER BY CAST(Ms AS FLOAT)) OVER (PARTITION BY Status) / 3600000.0 AS P90Hours
    FROM dwell
    ORDER BY Status
END
