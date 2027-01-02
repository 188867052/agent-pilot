using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using Dapper;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-296：/api/performance 性能面板数据。概览（汇总 / 汇总分位数 / 按接口聚合）与慢请求 Top10
/// 由存储过程 [dbo].[spApiPerformance_GetOverview] 一次调用返回 4 个结果集（脚本位于 Migrations/StoredProcedures，
/// 每次启动由 SharedKit StoredProcedureRunner 全量 CREATE OR ALTER 更新并校验结果集契约）；
/// AP-301：慢请求 Top10 从应用层 EF 查询并入第 4 个结果集，数据库往返 2 次 → 1 次；
/// AP-301 返工：4 个结果集由 Dapper 的 QueryMultipleAsync 按列名映射到强类型行模型
/// （Data/ApiPerformanceRows.cs），不再手写 reader.ReadAsync + GetString/GetInt64 逐列取值。
/// 分位数口径：第 ceil(p*n) 个样本（nearest-rank），空窗口返回 0；端点上只对聚合结果排序分页。
/// </summary>
public sealed class ApiPerformanceService(AppDbContext db, ApiLogWriter? logWriter = null)
{
    // AP-393 返工：构造期解析连接串，存储过程查询使用独立连接，不依赖请求作用域 DbContext 的存活期。
    private readonly string _connectionString = StoredProcedureQuery.ResolveConnectionString(db);

    private const long SlowThresholdMs = 1000;
    private const string OverviewProcedure = "spApiPerformance_GetOverview";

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

        // 概览与慢请求 Top10：1 次存储过程调用返回 4 个结果集（汇总 / 分位数 / 按接口聚合 / 慢请求 Top10）。
        // AP-301 返工：由 Dapper 按列名映射到强类型行模型（ReadFirstOrDefaultAsync / ReadAsync），不手写 reader 取值。
        PerformanceSummaryRow summaryRow;
        PerformancePercentileRow percentileRow;
        List<PerformanceEndpointRow> endpointRows;
        List<PerformanceSlowRequestRow> slowRows;
        (summaryRow, percentileRow, endpointRows, slowRows) = await StoredProcedureQuery.ExecuteAsync(
            _connectionString,
            OverviewProcedure,
            new
            {
                FromMs = fromMs,
                Term = term,
                Pattern = pattern,
                SlowThresholdMs
            },
            async results =>
            {
                // 结果集 1：汇总（单行）
                var summary = await results.ReadFirstOrDefaultAsync<PerformanceSummaryRow>() ?? new PerformanceSummaryRow();

                // 结果集 2：汇总分位数（单行；空窗口由 SQL 的 ISNULL 返回 0）
                var percentile = await results.ReadFirstOrDefaultAsync<PerformancePercentileRow>() ?? new PerformancePercentileRow();

                // 结果集 3：按接口聚合（已按 Method + RoutePath 去重分组）
                var endpoints = (await results.ReadAsync<PerformanceEndpointRow>()).AsList();

                // 结果集 4（AP-301）：慢请求 Top10（耗时降序，同耗时按 Id 降序）
                var slow = (await results.ReadAsync<PerformanceSlowRequestRow>()).AsList();
                return (summary, percentile, endpoints, slow);
            },
            cancellationToken);

        var slowRequests = slowRows
            .Select(row => new ApiPerformanceSlowRequest(
                row.RequestedAtUtc,
                row.Method,
                row.Path,
                row.QueryString,
                row.DurationMs,
                row.StatusCode))
            .ToList();

        var summary = new ApiPerformanceSummary(
            summaryRow.TotalCalls,
            summaryRow.FailedCalls,
            Math.Round(summaryRow.AverageMs, 1),
            percentileRow.P50Ms,
            percentileRow.P95Ms,
            percentileRow.P99Ms,
            summaryRow.MaxMs,
            summaryRow.SlowCalls,
            logWriter?.DroppedCount ?? 0);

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
}
