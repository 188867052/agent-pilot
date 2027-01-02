using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using Dapper;

namespace AgentPilot.Api.Services;

/// <summary>AP-346：全项目存储过程 / 视图执行统计，独立于 API 请求性能。</summary>
public sealed class SqlPerformanceService(AppDbContext db)
{
    // AP-393 返工：构造期解析连接串，存储过程查询使用独立连接，不依赖请求作用域 DbContext 的存活期。
    private readonly string _connectionString = StoredProcedureQuery.ResolveConnectionString(db);

    private const string OverviewProcedure = "spSqlPerformance_GetOverview";
    private const long SlowThresholdMs = 1000;

    public async Task<SqlPerformanceResponse> GetAsync(
        string? range,
        string? search,
        string? sortBy,
        string? sortDir,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var now = DateTimeOffset.UtcNow;
        var from = (range ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "1h" => now.AddHours(-1),
            "7d" => now.AddDays(-7),
            "30d" => now.AddDays(-30),
            _ => now.AddHours(-24)
        };
        var term = (search ?? string.Empty).Trim();
        if (term.Length > 200) term = term[..200];
        (page, pageSize) = Paging.Normalize(page, pageSize);

        var rows = await StoredProcedureQuery.ExecuteAsync(
            _connectionString,
            OverviewProcedure,
            new
            {
                FromMs = from.ToUnixTimeMilliseconds(),
                Term = term,
                Pattern = "%" + term + "%",
                SortBy = (sortBy ?? "p95").Trim(),
                SortDir = string.Equals((sortDir ?? "desc").Trim(), "asc", StringComparison.OrdinalIgnoreCase) ? "asc" : "desc",
                Page = page,
                PageSize = pageSize,
                SlowThresholdMs
            },
            async results =>
            {
                var summary = await results.ReadFirstOrDefaultAsync<SqlPerformanceSummaryRow>() ?? new SqlPerformanceSummaryRow();
                var objects = (await results.ReadAsync<SqlPerformanceObjectRow>()).AsList();
                var executions = (await results.ReadAsync<SqlPerformanceExecutionRow>()).AsList();
                return (summary, objects, executions, summary.ObjectCount);
            },
            cancellationToken);

        var totalPages = Paging.TotalPages(rows.ObjectCount, pageSize);
        page = Math.Min(page, totalPages);
        var summary = new SqlPerformanceSummary(
            rows.summary.TotalExecutions, rows.summary.FailedExecutions,
            Math.Round(rows.summary.AverageMs, 1), rows.summary.P50Ms, rows.summary.P95Ms,
            rows.summary.P99Ms, rows.summary.MaxMs, rows.summary.SlowExecutions, rows.summary.ObjectCount);
        var objects = rows.objects.Select(row => new SqlPerformanceObject(
            row.ObjectType, row.ObjectName, row.Executions, row.FailedExecutions,
            Math.Round(row.AverageMs, 1), row.P50Ms, row.P95Ms, row.P99Ms, row.MaxMs,
            DateTimeOffset.FromUnixTimeMilliseconds(row.LastExecutedUnixMs))).ToArray();
        var executions = rows.executions.Select(row => new SqlPerformanceExecution(
            DateTimeOffset.FromUnixTimeMilliseconds(row.ExecutedAtUnixMs), row.ObjectType,
            row.ObjectName, row.DurationMs, row.Succeeded, row.Operation, row.ErrorMessage)).ToArray();
        return new SqlPerformanceResponse(summary, objects, executions, rows.ObjectCount, page, pageSize, totalPages);
    }
}
