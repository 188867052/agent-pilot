-- AP-393：/api/sql-performance 概览查询优化（第一轮 + 第二轮）。
-- 现象（2027-01-02 线上 24h 基线）：spSqlPerformance_GetOverview 8 次执行 avg 2568 ms、p50 3100 ms、p95 5190 ms。
-- 第一轮：覆盖索引 IX_DatabaseObjectExecutionLogs_Perf_Cover；#filtered 只留统计窄列（TOP 50 再按 Id 回表取宽列）；
--         全局 P50/P95/P99 单次 ROW_NUMBER 排序（最近秩：第 ceil(p*n) 个样本）。
-- 第二轮（第一轮部署后线上复核 avg 3684.7 ms 反升，分段剖析定位对象级双窗口 NVARCHAR 分区排序为主瓶颈）：
--         对象级聚合改用 INT 代理键分区：先对 #filtered 的 DISTINCT (ObjectType, ObjectName) 生成
--         #object_keys(ObjectKey INT IDENTITY)，再让 #filtered 按等值回连 #object_keys 后
--         以 k.ObjectKey 作为 ROW_NUMBER / COUNT(*) OVER 的分区键（INT 比较代替 NVARCHAR(32)+NVARCHAR(256)），
--         最后按 ObjectKey 回连 #object_keys 取回 ObjectType / ObjectName 输出。
--         实测对象级聚合 elapsed 2819 ms → 278 ms，新旧结果 232 个对象逐行一致（分位口径不变）。
-- 三个结果集的列名 / 列顺序 / 数值语义不变（结果集契约不变）。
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

    -- 对象代理键：DISTINCT (ObjectType, ObjectName) 生成 INT 自增键，后续窗口分区只用 INT 比较。
    SELECT IDENTITY(INT, 1, 1) AS ObjectKey, ObjectType, ObjectName
    INTO #object_keys
    FROM (SELECT DISTINCT ObjectType, ObjectName FROM #filtered) k;

    -- 按对象聚合 + 分位数：分区键为 INT 代理键，按 DurationMs, Id 排序取最近秩样本。
    ;WITH ranked AS
    (
        SELECT k.ObjectKey, f.DurationMs, f.Succeeded, f.ExecutedAtUnixMs,
               ROW_NUMBER() OVER (PARTITION BY k.ObjectKey ORDER BY f.DurationMs, f.Id) AS rn,
               COUNT(*) OVER (PARTITION BY k.ObjectKey) AS sample_count
        FROM #filtered f
        INNER JOIN #object_keys k
            ON k.ObjectType = f.ObjectType AND k.ObjectName = f.ObjectName
    )
    SELECT k.ObjectType, k.ObjectName, COUNT(*) AS Executions,
           SUM(CASE WHEN r.Succeeded = 0 THEN 1 ELSE 0 END) AS FailedExecutions,
           AVG(CAST(r.DurationMs AS FLOAT)) AS AverageMs,
           MAX(CASE WHEN r.rn = CAST(CEILING(r.sample_count * 0.50) AS BIGINT) THEN r.DurationMs END) AS P50Ms,
           MAX(CASE WHEN r.rn = CAST(CEILING(r.sample_count * 0.95) AS BIGINT) THEN r.DurationMs END) AS P95Ms,
           MAX(CASE WHEN r.rn = CAST(CEILING(r.sample_count * 0.99) AS BIGINT) THEN r.DurationMs END) AS P99Ms,
           MAX(r.DurationMs) AS MaxMs, MAX(r.ExecutedAtUnixMs) AS LastExecutedUnixMs
    INTO #objects
    FROM ranked r
    INNER JOIN #object_keys k ON k.ObjectKey = r.ObjectKey
    GROUP BY k.ObjectType, k.ObjectName;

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
        SELECT f.DurationMs, f.Succeeded, ROW_NUMBER() OVER (ORDER BY f.DurationMs, f.Id) AS rn, COUNT(*) OVER () AS sample_count
        FROM #filtered f
    ) global_samples;

    -- 对象分页（#objects 仅对象级别，排序成本可忽略）。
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
