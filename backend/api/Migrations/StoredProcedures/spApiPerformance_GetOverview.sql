-- AP-296：性能面板概览查询专用存储过程。
-- 一次调用返回 3 个结果集（汇总 / 汇总分位数 / 按接口聚合），供 ApiPerformanceService 读取；
-- 过滤后的窗口数据只落一次 #Filtered 临时表供 3 个结果集复用，避免 3 次扫描 ApiLogs。
-- 分位数口径保持「第 ceil(p*n) 个样本」最近秩（与 ROW_NUMBER 原实现一致），空窗口返回 0。
-- RoutePath 显式 CAST 到 NVARCHAR(400)：线上最长路由 54 字符，避免 nvarchar(max) 作为分区/排序键时 Worktable 膨胀。
CREATE OR ALTER PROCEDURE [dbo].[spApiPerformance_GetOverview]
    @FromMs          BIGINT,
    @Term            NVARCHAR(400) = N'',
    @Pattern         NVARCHAR(400) = N'%%',
    @SlowThresholdMs BIGINT = 1000
AS
BEGIN
    SET NOCOUNT ON;

    CREATE TABLE #Filtered (
        [Method]           NVARCHAR(12)  NOT NULL,
        [RoutePath]        NVARCHAR(400) NOT NULL,
        [DurationMs]       BIGINT        NOT NULL,
        [Succeeded]        BIT           NOT NULL,
        [RequestedAtUnixMs] BIGINT       NOT NULL
    );

    INSERT INTO #Filtered ([Method], [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs])
    SELECT
        [Method],
        CAST(COALESCE([RouteTemplate], [Path]) AS NVARCHAR(400)),
        [DurationMs],
        [Succeeded],
        [RequestedAtUnixMs]
    FROM [system].[ApiLogs]
    WHERE [RequestedAtUnixMs] >= @FromMs
      AND (@Term = N'' OR [Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern)
    OPTION (RECOMPILE);

    -- 结果集 1：汇总行（调用量 / 失败 / 平均 / 最大 / 慢调用）。
    SELECT
        COUNT_BIG(*) AS [TotalCalls],
        CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
        CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
        CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
        CAST(ISNULL(SUM(CASE WHEN [DurationMs] >= @SlowThresholdMs THEN 1 ELSE 0 END), 0) AS BIGINT) AS [SlowCalls]
    FROM #Filtered;

    -- 结果集 2：汇总分位数（单次排序 + ROW_NUMBER 最近秩，空窗口返回 0）。
    SELECT
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 50 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P50Ms],
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 95 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P95Ms],
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 99 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P99Ms]
    FROM (
        SELECT [DurationMs], ROW_NUMBER() OVER (ORDER BY [DurationMs]) AS [Rn]
        FROM #Filtered
    ) AS [Values]
    CROSS JOIN (
        SELECT COUNT_BIG(*) AS [N]
        FROM #Filtered
    ) AS [Counts];

    -- 结果集 3：按接口聚合（Method + RoutePath 分组，组内行号定位最近秩分位）。
    WITH [Numbered] AS (
        SELECT
            [Method], [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs],
            ROW_NUMBER() OVER (PARTITION BY [Method], [RoutePath] ORDER BY [DurationMs]) AS [Rn],
            COUNT_BIG(*) OVER (PARTITION BY [Method], [RoutePath]) AS [N]
        FROM #Filtered
    )
    SELECT
        [Method] AS [Method],
        [RoutePath] AS [Path],
        CAST(COUNT_BIG(*) AS BIGINT) AS [Calls],
        CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
        CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 50 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P50Ms],
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 95 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P95Ms],
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 99 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P99Ms],
        CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
        CAST(MAX([RequestedAtUnixMs]) AS BIGINT) AS [LastSeenUnixMs]
    FROM [Numbered]
    GROUP BY [Method], [RoutePath];
END
