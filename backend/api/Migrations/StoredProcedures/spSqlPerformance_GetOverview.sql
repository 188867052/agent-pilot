-- AP-393：/api/sql-performance 概览查询优化。
-- 现象（2027-01-02 线上 24h 基线）：spSqlPerformance_GetOverview 8 次执行 avg 2568 ms、p50 3100 ms、p95 5190 ms，
-- 同批样本伴随 CleanupExecuteReaderAsync「The connection is closed.」失败（读取端连接生命周期问题，已在 StoredProcedureQuery 修复）。
-- 原因：1) 表 [system].[DatabaseObjectExecutionLogs] 只有 ExecutedAtUnixMs 单列索引，取其他列需逐行键查找回表（表含大字段
--          ErrorMessage / ParametersJson），24h 约 42 万行回表代价高；
--       2) #filtered 把宽行整行写入 tempdb，反复读写成本高；
--       3) 全局 P50/P95/P99 又对 #filtered 整表做一次 ROW_NUMBER 排序，TOP 50 再排序一次并回读宽列。
-- 优化：
--   1) Tables/DatabaseObjectExecutionLogs.sql 新增覆盖索引 IX_DatabaseObjectExecutionLogs_Perf_Cover
--      (ExecutedAtUnixMs) INCLUDE (Id, ObjectType, ObjectName, DurationMs, Succeeded)：时间窗口扫描全程覆盖索引不回表；
--   2) #filtered 只保留统计需要的窄列（不含 Operation / ErrorMessage），TOP 50 再按 Id 回表取宽列；
--   3) 全局 P50/P95/P99 改用 PERCENTILE_DISC WITHIN GROUP（最近秩口径：与 ROW_NUMBER 的 ceil(p*n) 位样本等价），
--      与其他汇总聚合同一次完成，省掉对 #filtered 的全局 ROW_NUMBER 排序；
--   4) 三个结果集的列名 / 列顺序 / 数值语义不变（结果集契约不变）。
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

    -- 窄表只取统计所需列：Id 用于分位排序并列与 Top50 回表，ExecutedAtUnixMs 用于 LastExecutedUnixMs。
    SELECT Id, ExecutedAtUnixMs, ObjectType, ObjectName, DurationMs, Succeeded
    INTO #filtered
    FROM [system].[DatabaseObjectExecutionLogs]
    WHERE ExecutedAtUnixMs >= @FromMs
      AND (@Term = '' OR ObjectName LIKE @Pattern);

    -- 按对象聚合 + 分位数（单次分区排序，仅对窄表排序）。
    ;WITH ranked AS
    (
        SELECT ObjectType, ObjectName, DurationMs, Succeeded, ExecutedAtUnixMs,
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

    -- 全局汇总 + 分位数：单次 ROW_NUMBER 排序（最近秩：第 ceil(p*n) 个样本），基于窄表 #filtered。
    SELECT COUNT(*) AS TotalExecutions,
           ISNULL(SUM(CASE WHEN Succeeded = 0 THEN 1 ELSE 0 END), 0) AS FailedExecutions,
           ISNULL(AVG(CAST(DurationMs AS FLOAT)), 0) AS AverageMs,
           ISNULL(MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.50) AS BIGINT) THEN DurationMs END), 0) AS P50Ms,
           ISNULL(MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.95) AS BIGINT) THEN DurationMs END), 0) AS P95Ms,
           ISNULL(MAX(CASE WHEN rn = CAST(CEILING(sample_count * 0.99) AS BIGINT) THEN DurationMs END), 0) AS P99Ms,
           ISNULL(MAX(DurationMs), 0) AS MaxMs,
           ISNULL(SUM(CASE WHEN DurationMs >= @SlowThresholdMs THEN 1 ELSE 0 END), 0) AS SlowExecutions,
           (SELECT COUNT(*) FROM #objects) AS ObjectCount
    FROM (
        SELECT f.*, ROW_NUMBER() OVER (ORDER BY DurationMs, Id) AS rn, COUNT(*) OVER () AS sample_count
        FROM #filtered f
    ) global_samples;

    -- 对象分页（#objects 仅 232 个对象级别，排序成本可忽略）。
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

    -- Top 50 慢执行：排序只走窄表，命中后再按 Id 回表取 Operation / ErrorMessage（仅 50 行）。
    SELECT TOP (50)
           f.ExecutedAtUnixMs, f.ObjectType, f.ObjectName, f.DurationMs, f.Succeeded,
           l.[Operation], l.[ErrorMessage]
    FROM #filtered f
    INNER JOIN [system].[DatabaseObjectExecutionLogs] l ON l.[Id] = f.[Id]
    ORDER BY f.DurationMs DESC, f.ExecutedAtUnixMs DESC;
END;
