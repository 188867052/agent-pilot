using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-296 第一阶段：/api/performance 聚合全部下推到 SQL Server 执行（COUNT/AVG/MAX + 单次排序行号最近秩），
/// 不再把时间窗口内的明细行（此前最多 200,000 行）整批读入内存排序；端点上仍只对聚合结果（约百行）排序分页。
/// 分位数口径与原实现一致：第 ceil(p*n) 个样本，等价于原 nearest-rank 算法。
/// </summary>
public sealed class ApiPerformanceService(AppDbContext db, ApiLogWriter? logWriter = null)
{
    private const long SlowThresholdMs = 1000;

    private const string FilterClause = "[RequestedAtUnixMs] >= {0} AND ({1} = N'' OR [Path] LIKE {2} OR [RouteTemplate] LIKE {2})";

    public async Task<ApiPerformanceResponse> GetAsync(
        string? range,
        string? search,
        string? sortBy,
        string? sortDir,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var now = DateTimeOffset.UtcNow;
        var normalizedRange = (range ?? string.Empty).Trim().ToLowerInvariant();
        var from = normalizedRange switch
        {
            "1h" => now.AddHours(-1),
            "7d" => now.AddDays(-7),
            "30d" => now.AddDays(-30),
            _ => now.AddHours(-24)
        };
        var fromMs = from.ToUnixTimeMilliseconds();
        var term = (search ?? string.Empty).Trim();
        var pattern = "%" + term + "%";

        // 慢请求 Top10 仍走 EF 查询（只取 10 条明细，代价可忽略）。
        var slowQuery = db.ApiLogs.AsNoTracking()
            .Where(log => log.RequestedAtUnixMs >= fromMs);
        if (term.Length > 0)
            slowQuery = slowQuery.Where(log => log.Path.Contains(term) ||
                (log.RouteTemplate != null && log.RouteTemplate.Contains(term)));
        var slowRequests = await slowQuery
            .OrderByDescending(log => log.DurationMs)
            .ThenByDescending(log => log.Id)
            .Take(10)
            .Select(log => new ApiPerformanceSlowRequest(
                log.RequestedAtUtc,
                log.Method,
                log.RouteTemplate ?? log.Path,
                log.QueryString,
                log.DurationMs,
                log.StatusCode))
            .ToListAsync(cancellationToken);

        // 1) 汇总：调用量 / 失败 / 平均 / 最大 / 慢调用，全部由数据库聚合。
        var summarySql = $"""
            SELECT
                COUNT_BIG(*) AS [TotalCalls],
                CAST(ISNULL(SUM(CASE WHEN [Succeeded] = 0 THEN 1 ELSE 0 END), 0) AS BIGINT) AS [FailedCalls],
                CAST(ISNULL(AVG(CAST([DurationMs] AS FLOAT)), 0) AS FLOAT) AS [AverageMs],
                CAST(ISNULL(MAX([DurationMs]), 0) AS BIGINT) AS [MaxMs],
                CAST(ISNULL(SUM(CASE WHEN [DurationMs] >= {SlowThresholdMs} THEN 1 ELSE 0 END), 0) AS BIGINT) AS [SlowCalls]
            FROM [system].[ApiLogs]
            WHERE {FilterClause}
            """;
        var summaryRow = (await db.Database
            .SqlQueryRaw<SummaryRow>(summarySql, fromMs, term, pattern)
            .ToListAsync(cancellationToken))
            .FirstOrDefault() ?? new SummaryRow();

        // 2) 汇总分位数：最近秩口径（第 ceil(p*n) 个样本，空窗口返回 0）。
        //    用单次排序 + ROW_NUMBER 定位替代 PERCENTILE_DISC 的三次窗口排序：线上 9 万行窗口实测 1.4s → 0.2s
        //    （PERCENTILE_DISC 的 Worktable 逻辑读约 58 万）。
        var percentileSql = $"""
            SELECT
                CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 50 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P50Ms],
                CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 95 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P95Ms],
                CAST(ISNULL(MAX(CASE WHEN [Rn] = ([N] * 99 + 99) / 100 THEN [DurationMs] END), 0) AS BIGINT) AS [P99Ms]
            FROM (
                SELECT [DurationMs], ROW_NUMBER() OVER (ORDER BY [DurationMs]) AS [Rn]
                FROM [system].[ApiLogs]
                WHERE {FilterClause}
            ) AS [Values]
            CROSS JOIN (
                SELECT COUNT_BIG(*) AS [N]
                FROM [system].[ApiLogs]
                WHERE {FilterClause}
            ) AS [Counts]
            """;
        var pct = (await db.Database
            .SqlQueryRaw<PercentileRow>(percentileSql, fromMs, term, pattern)
            .ToListAsync(cancellationToken))
            .FirstOrDefault() ?? new PercentileRow();

        var summary = new ApiPerformanceSummary(
            summaryRow.TotalCalls,
            summaryRow.FailedCalls,
            Math.Round(summaryRow.AverageMs, 1),
            pct.P50Ms,
            pct.P95Ms,
            pct.P99Ms,
            summaryRow.MaxMs,
            summaryRow.SlowCalls,
            logWriter?.DroppedCount ?? 0);

        // 3) 按接口聚合：METHOD + 路由模板（无模板时退化为 Path）分组，分位数用组内行号定位最近秩。
        //    RoutePath 显式 CAST 到 NVARCHAR(400)（线上实测最长路由 54 字符），避免 nvarchar(max) 作为
        //    PARTITION BY 键时窗口排序在 Worktable 中膨胀（实测 2.2s → 0.4s）。
        var endpointSql = $"""
            WITH [Filtered] AS (
                SELECT [Method], CAST(COALESCE([RouteTemplate], [Path]) AS NVARCHAR(400)) AS [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs]
                FROM [system].[ApiLogs]
                WHERE {FilterClause}
            ),
            [Numbered] AS (
                SELECT
                    [Method], [RoutePath], [DurationMs], [Succeeded], [RequestedAtUnixMs],
                    ROW_NUMBER() OVER (PARTITION BY [Method], [RoutePath] ORDER BY [DurationMs]) AS [Rn],
                    COUNT_BIG(*) OVER (PARTITION BY [Method], [RoutePath]) AS [N]
                FROM [Filtered]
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
            GROUP BY [Method], [RoutePath]
            """;
        var endpointRows = await db.Database
            .SqlQueryRaw<EndpointRow>(endpointSql, fromMs, term, pattern)
            .ToListAsync(cancellationToken);

        var endpoints = endpointRows
            .Select(row => new ApiPerformanceEndpoint(
                row.Method,
                row.Path,
                row.Calls,
                row.FailedCalls,
                Math.Round(row.AverageMs, 1),
                row.P50Ms,
                row.P95Ms,
                row.P99Ms,
                row.MaxMs,
                DateTimeOffset.FromUnixTimeMilliseconds(row.LastSeenUnixMs)))
            .ToList();

        // AP-169: 表格所有列均支持点击表头排序（sortBy 指定列、sortDir 指定升/降序）。
        var descending = !string.Equals((sortDir ?? "desc").Trim(), "asc", StringComparison.OrdinalIgnoreCase);
        var ordered = (sortBy ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "path" => OrderBy(endpoints, item => item.Path, descending, StringComparer.OrdinalIgnoreCase),
            "method" => OrderBy(endpoints, item => item.Method, descending, StringComparer.OrdinalIgnoreCase),
            "calls" or "count" => OrderBy(endpoints, item => item.Calls, descending),
            "failed" or "failedcalls" => OrderBy(endpoints, item => item.FailedCalls, descending),
            "avg" or "average" => OrderBy(endpoints, item => item.AverageMs, descending),
            "p50" => OrderBy(endpoints, item => item.P50Ms, descending),
            "max" => OrderBy(endpoints, item => item.MaxMs, descending),
            "p99" => OrderBy(endpoints, item => item.P99Ms, descending),
            "lastseen" or "lastseenatutc" => OrderBy(endpoints, item => item.LastSeenAtUtc, descending),
            "p95" => OrderBy(endpoints, item => item.P95Ms, descending),
            _ => OrderBy(endpoints, item => item.P95Ms, true)
        };
        var allEndpoints = ordered.ThenBy(item => item.Method).ThenBy(item => item.Path).ToArray();

        // AP-277：分页归一化走公共 Paging。
        (page, pageSize) = Paging.Normalize(page, pageSize);
        var total = allEndpoints.Length;
        var totalPages = Paging.TotalPages(total, pageSize);
        page = Math.Min(page, totalPages);
        var pagedEndpoints = allEndpoints.Skip(Paging.Skip(page, pageSize)).Take(pageSize).ToArray();

        return new ApiPerformanceResponse(
            summary,
            pagedEndpoints,
            slowRequests,
            false,
            total,
            page,
            pageSize,
            totalPages);
    }

    private static IOrderedEnumerable<ApiPerformanceEndpoint> OrderBy<TKey>(
        IEnumerable<ApiPerformanceEndpoint> items,
        Func<ApiPerformanceEndpoint, TKey> keySelector,
        bool descending,
        IComparer<TKey>? comparer = null)
        => descending ? items.OrderByDescending(keySelector, comparer) : items.OrderBy(keySelector, comparer);

    private sealed class SummaryRow
    {
        public long TotalCalls { get; set; }
        public long FailedCalls { get; set; }
        public double AverageMs { get; set; }
        public long MaxMs { get; set; }
        public long SlowCalls { get; set; }
    }

    private sealed class PercentileRow
    {
        public long P50Ms { get; set; }
        public long P95Ms { get; set; }
        public long P99Ms { get; set; }
    }

    private sealed class EndpointRow
    {
        public string Method { get; set; } = string.Empty;
        public string Path { get; set; } = string.Empty;
        public long Calls { get; set; }
        public long FailedCalls { get; set; }
        public double AverageMs { get; set; }
        public long P50Ms { get; set; }
        public long P95Ms { get; set; }
        public long P99Ms { get; set; }
        public long MaxMs { get; set; }
        public long LastSeenUnixMs { get; set; }
    }
}
