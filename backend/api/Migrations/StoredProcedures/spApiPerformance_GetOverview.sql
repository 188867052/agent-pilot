-- AP-296：性能面板概览查询专用存储过程。
-- 一次调用返回 4 个结果集（汇总 / 汇总分位数 / 按接口聚合 / 慢请求 Top10），供 ApiPerformanceService 读取；
-- 去掉应用层 3 次 SqlQueryRaw 往返与 EF 物化，SQL 收敛到本文件统一评审。
-- AP-301：慢请求 Top10 并入第 4 个结果集（原应用层 EF 查询），/api/performance 数据库往返 2 次 → 1 次。
-- 分位数口径保持「第 ceil(p*n) 个样本」最近秩（与 RowNumber 原实现一致），空窗口返回 0。
-- RoutePath 显式 CAST 到 NVARCHAR(400)：线上最长路由 54 字符，避免 nvarchar(max) 作为分区/排序键时 Worktable 膨胀。
-- 注：实测（24h 约 10 万行）用 #Filtered 临时表复用扫描反而比 3 条直查慢约 100ms（写 tempdb + 回读开销大于 2 次索引扫描），故保持直查。
-- AP-318：新增 IX_ApiLogs_Perf_RequestedAt_Cover / IX_ApiLogs_Perf_DurationDesc_IdDesc 两个索引，由优化器按实际谓词自行选择，
-- 不使用 WITH (INDEX(...)) 强制提示：@Term 参数化 OR 谓词会引用 Path/RouteTemplate（NVARCHAR(MAX) 不在覆盖索引中），
-- 强制覆盖索引提示会触发逐行键查找（实测逻辑读 300,336 → 811,929，+170%），取消强制提示后由优化器选择最优扫描路径。
-- AP-330（第二轮）：结果集 3 改两阶段聚合消除窗口溢出；/api/performance 加进程内单飞合并（SingleFlight）；设置页轮询接入页面可见性门控。
-- AP-330：AP-318 上线后线上复核发现冷路径仍需 2.7 s（24h 120,813 行、单次扫描 363,227 逻辑读 ≈ 3 页/行），
-- 原因是 Path / RouteTemplate 为 NVARCHAR(MAX) LOB 列：参数化 (@Term = N'' OR [Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern)
-- 让优化器为通用计划保留这两列引用，覆盖索引无法包含它们，只能「时间索引 + 逐行键查找」。
-- 改造：1) 表新增持久化计算列 [RoutePath] = CAST(COALESCE([RouteTemplate], [Path]) AS NVARCHAR(400)) 并纳入两个覆盖索引；
--       2) 按 @Term 是否为空拆分支：无搜索词（性能面板默认调用）分支谓词只有时间窗口、输出只取 [RoutePath]，全程覆盖索引不回表；
--          带搜索词分支保持原语义（搜索本身需要对 LOB 列 LIKE 匹配）。
CREATE OR ALTER PROCEDURE [dbo].[spApiPerformance_GetOverview]
    @FromMs          BIGINT,
    @Term            NVARCHAR(400) = N'',
    @Pattern         NVARCHAR(400) = N'%%',
    @SlowThresholdMs BIGINT = 1000
AS
BEGIN
    SET NOCOUNT ON;

    -- ============ 分支一：无搜索词（性能面板默认调用，覆盖索引路径） ============
    IF @Term = N''
    BEGIN
        -- 结果集 1：汇总行（调用量 / 失败 / 平均 / 最大 / 慢调用）。
        SELECT
            COUNT_BIG(*) AS [TotalCalls],
            CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
            CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
            CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
            CAST(ISNULL(SUM(CASE WHEN [DurationMs] >= @SlowThresholdMs THEN 1 ELSE 0 END), 0) AS BIGINT) AS [SlowCalls]
        FROM [system].[ApiLogs]
        WHERE [RequestedAtUnixMs] >= @FromMs;

        -- 结果集 2：汇总分位数（单次排序 + ROW_NUMBER 最近秩，空窗口返回 0）。
        SELECT
            CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 50 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P50Ms],
            CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 95 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P95Ms],
            CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 99 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P99Ms]
        FROM (
            SELECT [DurationMs], ROW_NUMBER() OVER (ORDER BY [DurationMs]) AS [Rn]
            FROM [system].[ApiLogs]
            WHERE [RequestedAtUnixMs] >= @FromMs
        ) AS [Values]
        CROSS JOIN (
            SELECT COUNT_BIG(*) AS [N]
            FROM [system].[ApiLogs]
            WHERE [RequestedAtUnixMs] >= @FromMs
        ) AS [Counts];

        -- 结果集 3（AP-330 第二轮）：按接口聚合，两阶段写法——先 GROUP BY 聚合基础指标，再只对分位名次行做 ROW_NUMBER 定位。
        -- 原写法在同一扫描上同时维护 ROW_NUMBER 与 COUNT_BIG(*) OVER 两个窗口，导致 Worktable 溢出（沙箱 276k 逻辑读、CPU ~1.2 s）；
        -- 两阶段写法拆掉计数窗口，沙箱实测 RS3 CPU 1,223 → 645 ms，分位口径（第 ceil(p*n) 个样本，最近秩）不变。
        WITH [Filtered] AS (
            SELECT [Method], [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs]
            FROM [system].[ApiLogs]
            WHERE [RequestedAtUnixMs] >= @FromMs
        ),
        [Agg] AS (
            SELECT [Method], [RoutePath],
                COUNT_BIG(*) AS [Calls],
                CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
                CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
                CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
                CAST(MAX([RequestedAtUnixMs]) AS BIGINT) AS [LastSeenUnixMs]
            FROM [Filtered]
            GROUP BY [Method], [RoutePath]
        ),
        [Ranked] AS (
            SELECT [Method], [RoutePath], [DurationMs],
                ROW_NUMBER() OVER (PARTITION BY [Method], [RoutePath] ORDER BY [DurationMs]) AS [Rn]
            FROM [Filtered]
        )
        SELECT
            a.[Method] AS [Method],
            a.[RoutePath] AS [Path],
            CAST(a.[Calls] AS BIGINT) AS [Calls],
            a.[FailedCalls] AS [FailedCalls],
            a.[AverageMs] AS [AverageMs],
            CAST(ISNULL(MAX(CASE WHEN r.[Rn] = (a.[Calls] * 50 + 99) / 100 THEN r.[DurationMs] END), 0) AS BIGINT) AS [P50Ms],
            CAST(ISNULL(MAX(CASE WHEN r.[Rn] = (a.[Calls] * 95 + 99) / 100 THEN r.[DurationMs] END), 0) AS BIGINT) AS [P95Ms],
            CAST(ISNULL(MAX(CASE WHEN r.[Rn] = (a.[Calls] * 99 + 99) / 100 THEN r.[DurationMs] END), 0) AS BIGINT) AS [P99Ms],
            a.[MaxMs] AS [MaxMs],
            a.[LastSeenUnixMs] AS [LastSeenUnixMs]
        FROM [Agg] AS a
        LEFT JOIN [Ranked] AS r
            ON r.[Method] = a.[Method]
           AND r.[RoutePath] = a.[RoutePath]
           AND r.[Rn] IN ((a.[Calls] * 50 + 99) / 100, (a.[Calls] * 95 + 99) / 100, (a.[Calls] * 99 + 99) / 100)
        GROUP BY a.[Method], a.[RoutePath], a.[Calls], a.[FailedCalls], a.[AverageMs], a.[MaxMs], a.[LastSeenUnixMs];

        -- 结果集 4（AP-301）：慢请求 Top10（耗时降序，同耗时按 Id 降序）。
        SELECT TOP (10)
            [RequestedAtUtc] AS [RequestedAtUtc],
            [Method] AS [Method],
            [RoutePath] AS [Path],
            [QueryString] AS [QueryString],
            [DurationMs] AS [DurationMs],
            [StatusCode] AS [StatusCode]
        FROM [system].[ApiLogs]
        WHERE [RequestedAtUnixMs] >= @FromMs
        ORDER BY [DurationMs] DESC, [Id] DESC;

        RETURN;
    END

    -- ============ 分支二：带搜索词（按 Path / RouteTemplate 模糊匹配，语义与改造前一致） ============
    -- 结果集 1：汇总行（调用量 / 失败 / 平均 / 最大 / 慢调用）。
    SELECT
        COUNT_BIG(*) AS [TotalCalls],
        CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
        CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
        CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
        CAST(ISNULL(SUM(CASE WHEN [DurationMs] >= @SlowThresholdMs THEN 1 ELSE 0 END), 0) AS BIGINT) AS [SlowCalls]
    FROM [system].[ApiLogs]
    WHERE [RequestedAtUnixMs] >= @FromMs
      AND ([Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern);

    -- 结果集 2：汇总分位数。
    SELECT
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 50 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P50Ms],
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 95 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P95Ms],
        CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 99 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P99Ms]
    FROM (
        SELECT [DurationMs], ROW_NUMBER() OVER (ORDER BY [DurationMs]) AS [Rn]
        FROM [system].[ApiLogs]
        WHERE [RequestedAtUnixMs] >= @FromMs
          AND ([Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern)
    ) AS [Values]
    CROSS JOIN (
        SELECT COUNT_BIG(*) AS [N]
        FROM [system].[ApiLogs]
        WHERE [RequestedAtUnixMs] >= @FromMs
          AND ([Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern)
    ) AS [Counts];

    -- 结果集 3（AP-330 第二轮）：按接口聚合，两阶段写法（与无搜索词分支同口径）。
    WITH [Filtered] AS (
        SELECT [Method], [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs]
        FROM [system].[ApiLogs]
        WHERE [RequestedAtUnixMs] >= @FromMs
          AND ([Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern)
    ),
    [Agg] AS (
        SELECT [Method], [RoutePath],
            COUNT_BIG(*) AS [Calls],
            CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
            CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
            CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
            CAST(MAX([RequestedAtUnixMs]) AS BIGINT) AS [LastSeenUnixMs]
        FROM [Filtered]
        GROUP BY [Method], [RoutePath]
    ),
    [Ranked] AS (
        SELECT [Method], [RoutePath], [DurationMs],
            ROW_NUMBER() OVER (PARTITION BY [Method], [RoutePath] ORDER BY [DurationMs]) AS [Rn]
        FROM [Filtered]
    )
    SELECT
        a.[Method] AS [Method],
        a.[RoutePath] AS [Path],
        CAST(a.[Calls] AS BIGINT) AS [Calls],
        a.[FailedCalls] AS [FailedCalls],
        a.[AverageMs] AS [AverageMs],
        CAST(ISNULL(MAX(CASE WHEN r.[Rn] = (a.[Calls] * 50 + 99) / 100 THEN r.[DurationMs] END), 0) AS BIGINT) AS [P50Ms],
        CAST(ISNULL(MAX(CASE WHEN r.[Rn] = (a.[Calls] * 95 + 99) / 100 THEN r.[DurationMs] END), 0) AS BIGINT) AS [P95Ms],
        CAST(ISNULL(MAX(CASE WHEN r.[Rn] = (a.[Calls] * 99 + 99) / 100 THEN r.[DurationMs] END), 0) AS BIGINT) AS [P99Ms],
        a.[MaxMs] AS [MaxMs],
        a.[LastSeenUnixMs] AS [LastSeenUnixMs]
    FROM [Agg] AS a
    LEFT JOIN [Ranked] AS r
        ON r.[Method] = a.[Method]
       AND r.[RoutePath] = a.[RoutePath]
       AND r.[Rn] IN ((a.[Calls] * 50 + 99) / 100, (a.[Calls] * 95 + 99) / 100, (a.[Calls] * 99 + 99) / 100)
    GROUP BY a.[Method], a.[RoutePath], a.[Calls], a.[FailedCalls], a.[AverageMs], a.[MaxMs], a.[LastSeenUnixMs];

    -- 结果集 4（AP-301）：慢请求 Top10。
    SELECT TOP (10)
        [RequestedAtUtc] AS [RequestedAtUtc],
        [Method] AS [Method],
        [RoutePath] AS [Path],
        [QueryString] AS [QueryString],
        [DurationMs] AS [DurationMs],
        [StatusCode] AS [StatusCode]
    FROM [system].[ApiLogs]
    WHERE [RequestedAtUnixMs] >= @FromMs
      AND ([Path] LIKE @Pattern OR [RouteTemplate] LIKE @Pattern)
    ORDER BY [DurationMs] DESC, [Id] DESC;
END
