CREATE OR ALTER PROCEDURE [dbo].[spSqlPerformance_GetOverview]
    @FromMs BIGINT,
    @Term NVARCHAR(200),
    @Pattern NVARCHAR(202),
    @SortBy NVARCHAR(32),
    @SortDir NVARCHAR(4),
    @Page INT,
    @PageSize INT,
    @SlowThresholdMs BIGINT
AS
BEGIN
    SET NOCOUNT ON;

    SELECT Id, ExecutedAtUnixMs, ObjectType, ObjectName, DurationMs, Succeeded, Operation, ErrorMessage
    INTO #filtered
    FROM [system].[DatabaseObjectExecutionLogs]
    WHERE ExecutedAtUnixMs >= @FromMs
      AND (@Term = '' OR ObjectName LIKE @Pattern);

    ;WITH ranked AS
    (
        SELECT Id, ExecutedAtUnixMs, ObjectType, ObjectName, DurationMs, Succeeded, Operation, ErrorMessage,
               ROW_NUMBER() OVER (PARTITION BY ObjectType, ObjectName ORDER BY DurationMs, Id) AS rn,
               COUNT(*) OVER (PARTITION BY ObjectType, ObjectName) AS sample_count
        FROM #filtered
    )
    SELECT ObjectType, ObjectName, COUNT(*) AS Executions,
           SUM(CASE WHEN Succeeded = 0 THEN 1 ELSE 0 END) AS FailedExecutions,
           AVG(CAST(DurationMs AS FLOAT)) AS AverageMs,
           MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.50) AS BIGINT) THEN DurationMs END) AS P50Ms,
           MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.95) AS BIGINT) THEN DurationMs END) AS P95Ms,
           MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.99) AS BIGINT) THEN DurationMs END) AS P99Ms,
           MAX(DurationMs) AS MaxMs, MAX(ExecutedAtUnixMs) AS LastExecutedUnixMs
    INTO #objects
    FROM ranked
    GROUP BY ObjectType, ObjectName;

    SELECT COUNT(*) AS TotalExecutions,
           SUM(CASE WHEN Succeeded = 0 THEN 1 ELSE 0 END) AS FailedExecutions,
           ISNULL(AVG(CAST(DurationMs AS FLOAT)), 0) AS AverageMs,
           MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.50) AS BIGINT) THEN DurationMs END) AS P50Ms,
           MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.95) AS BIGINT) THEN DurationMs END) AS P95Ms,
           MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.99) AS BIGINT) THEN DurationMs END) AS P99Ms,
           ISNULL(MAX(DurationMs), 0) AS MaxMs,
           SUM(CASE WHEN DurationMs >= @SlowThresholdMs THEN 1 ELSE 0 END) AS SlowExecutions,
           (SELECT COUNT(*) FROM #objects) AS ObjectCount
    FROM (
        SELECT f.*, ROW_NUMBER() OVER (ORDER BY DurationMs, Id) AS rn, COUNT(*) OVER () AS sample_count
        FROM #filtered f
    ) global_samples;

    SELECT ObjectType, ObjectName, Executions, FailedExecutions, AverageMs,
           P50Ms, P95Ms, P99Ms, MaxMs, LastExecutedUnixMs
    FROM (
        SELECT ObjectType, ObjectName, Executions, FailedExecutions, AverageMs,
               P50Ms, P95Ms, P99Ms, MaxMs, LastExecutedUnixMs,
               ROW_NUMBER() OVER (
            ORDER BY
                CASE WHEN @SortDir = 'asc' THEN CASE @SortBy
                    WHEN 'objectName' THEN ObjectName WHEN 'objectType' THEN ObjectType
                    WHEN 'executions' THEN Executions WHEN 'failed' THEN FailedExecutions
                    WHEN 'avg' THEN AverageMs WHEN 'p50' THEN P50Ms WHEN 'p95' THEN P95Ms
                    WHEN 'p99' THEN P99Ms WHEN 'max' THEN MaxMs WHEN 'lastseen' THEN LastExecutedUnixMs END END ASC,
                CASE WHEN @SortDir = 'desc' THEN CASE @SortBy
                    WHEN 'objectName' THEN ObjectName WHEN 'objectType' THEN ObjectType
                    WHEN 'executions' THEN Executions WHEN 'failed' THEN FailedExecutions
                    WHEN 'avg' THEN AverageMs WHEN 'p50' THEN P50Ms WHEN 'p95' THEN P95Ms
                    WHEN 'p99' THEN P99Ms WHEN 'max' THEN MaxMs WHEN 'lastseen' THEN LastExecutedUnixMs END END DESC,
                ObjectType, ObjectName
        ) AS page_row
        FROM #objects
    ) paged
    WHERE page_row > (@Page - 1) * @PageSize AND page_row <= @Page * @PageSize;

    SELECT TOP (50) ExecutedAtUnixMs, ObjectType, ObjectName, DurationMs, Succeeded, Operation, ErrorMessage
    FROM #filtered
    ORDER BY DurationMs DESC, ExecutedAtUnixMs DESC;
END;
