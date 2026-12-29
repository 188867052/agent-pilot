using System.Data;
using System.Data.Common;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-296：/api/performance 性能面板数据。概览（汇总 / 汇总分位数 / 按接口聚合）由存储过程
/// [dbo].[spApiPerformance_GetOverview] 一次调用返回 3 个结果集（脚本位于 Migrations/StoredProcedures，
/// 每次启动由 SharedKit StoredProcedureRunner 全量 CREATE OR ALTER 更新并校验结果集契约）；
/// 慢请求 Top10 仍走 EF 查询（仅取 10 行）。
/// 分位数口径：第 ceil(p*n) 个样本（nearest-rank），空窗口返回 0；端点上只对聚合结果排序分页。
/// </summary>
public sealed class ApiPerformanceService(AppDbContext db, ApiLogWriter? logWriter = null)
{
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

        // 概览：1 次存储过程调用返回 3 个结果集（汇总 / 分位数 / 按接口聚合）。
        var summaryRow = new SummaryRow();
        var percentileRow = new PercentileRow();
        var endpointRows = new List<EndpointRow>();
        var connection = db.Database.GetDbConnection();
        var closeConnection = connection.State != ConnectionState.Open;
        if (closeConnection)
            await connection.OpenAsync(cancellationToken);
        try
        {
            await using var command = connection.CreateCommand();
            command.CommandType = CommandType.StoredProcedure;
            command.CommandText = OverviewProcedure;
            AddParameter(command, "@FromMs", fromMs);
            AddParameter(command, "@Term", term);
            AddParameter(command, "@Pattern", pattern);
            AddParameter(command, "@SlowThresholdMs", SlowThresholdMs);

            await using var reader = await command.ExecuteReaderAsync(cancellationToken);

            // 结果集 1：汇总
            if (await reader.ReadAsync(cancellationToken))
            {
                summaryRow = new SummaryRow
                {
                    TotalCalls = reader.GetInt64(0),
                    FailedCalls = reader.GetInt64(1),
                    AverageMs = reader.GetDouble(2),
                    MaxMs = reader.GetInt64(3),
                    SlowCalls = reader.GetInt64(4),
                };
            }

            // 结果集 2：汇总分位数
            if (await reader.NextResultAsync(cancellationToken) && await reader.ReadAsync(cancellationToken))
            {
                percentileRow = new PercentileRow
                {
                    P50Ms = reader.GetInt64(0),
                    P95Ms = reader.GetInt64(1),
                    P99Ms = reader.GetInt64(2),
                };
            }

            // 结果集 3：按接口聚合（已按 Method + RoutePath 去重分组）
            if (await reader.NextResultAsync(cancellationToken))
            {
                while (await reader.ReadAsync(cancellationToken))
                {
                    endpointRows.Add(new EndpointRow
                    {
                        Method = reader.GetString(0),
                        Path = reader.GetString(1),
                        Calls = reader.GetInt64(2),
                        FailedCalls = reader.GetInt64(3),
                        AverageMs = reader.GetDouble(4),
                        P50Ms = reader.GetInt64(5),
                        P95Ms = reader.GetInt64(6),
                        P99Ms = reader.GetInt64(7),
                        MaxMs = reader.GetInt64(8),
                        LastSeenUnixMs = reader.GetInt64(9),
                    });
                }
            }
        }
        finally
        {
            if (closeConnection)
                await connection.CloseAsync();
        }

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

    private static void AddParameter(DbCommand command, string name, object value)
    {
        var parameter = command.CreateParameter();
        parameter.ParameterName = name;
        parameter.Value = value;
        command.Parameters.Add(parameter);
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
