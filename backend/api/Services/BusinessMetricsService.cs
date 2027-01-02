using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-308：业务指标聚合——工单状态停留时长、当前积压、Agent 处理成功率与耗时趋势。
/// 全部采用 SQL 聚合（GROUP BY / 窗口函数），不把工单或日志明细拉进内存。
/// 口径：
/// - 停留时长：IssueHistories 中 Field=columnId 的状态进入记录（NewValue=状态名），停留到下一次状态变更，仍在当前状态则算到当前时间；
/// - 积压：当前 Issues 在非「已关闭」类别的看板列上的数量；
/// - Agent：automation.AgentActivityLogs 在窗口内的处理记录，关联工单当前处于 待发布/待验收/已关闭 类别视为成功，耗时 = FinishedAtUtc - StartedAtUtc。
/// </summary>
public sealed class BusinessMetricsService(AppDbContext db)
{
    // AP-393 返工：构造期解析连接串，存储过程查询使用独立连接，不依赖请求作用域 DbContext 的存活期。
    private readonly string _connectionString = StoredProcedureQuery.ResolveConnectionString(db);

    public const int MinDays = 1;
    public const int MaxDays = 90;

    private sealed class DwellRow
    {
        public string Status { get; set; } = string.Empty;
        public int SampleCount { get; set; }
        public double AverageHours { get; set; }
        public double P50Hours { get; set; }
        public double P90Hours { get; set; }
    }

    private sealed class AgentTrendRow
    {
        public string Date { get; set; } = string.Empty;
        public int TotalRuns { get; set; }
        public int SuccessRuns { get; set; }
        public double AverageMinutes { get; set; }
    }

    public async Task<BusinessMetricsResponse> GetAsync(string? projectKey, int days, CancellationToken cancellationToken)
    {
        var normalizedDays = Math.Clamp(days, MinDays, MaxDays);
        var key = TextValue.OrNull(projectKey)?.ToUpperInvariant();
        var nowUtc = DateTime.UtcNow;
        var fromUtc = nowUtc.AddDays(-normalizedDays);

        // 1) 当前积压：按列分组计数（Closed 类别不算积压，但仍返回给前端用于展示总量口径说明）。
        var issueQuery = db.Issues.AsNoTracking();
        if (key is not null)
        {
            var projectId = await db.Projects.AsNoTracking()
                .Where(project => project.Key == key)
                .Select(project => (int?)project.Id)
                .FirstOrDefaultAsync(cancellationToken);
            if (projectId is null)
            {
                return new BusinessMetricsResponse(key, normalizedDays, nowUtc, [], [], 0, [], 0, 0, 0, 0);
            }
            issueQuery = issueQuery.Where(issue => issue.ProjectId == projectId.Value);
        }

        var backlogRows = await (
            from issue in issueQuery
            join column in db.BoardColumns.AsNoTracking() on issue.ColumnId equals column.Id
            group issue by new { column.Name, column.Category, column.SortOrder } into g
            orderby g.Key.SortOrder, g.Key.Name
            select new
            {
                g.Key.Name,
                g.Key.Category,
                g.Key.SortOrder,
                Count = g.Count()
            }).ToListAsync(cancellationToken);

        var backlog = backlogRows
            .Select(row => new BacklogBucket(row.Name, row.Category.ToString(), row.Count, row.SortOrder))
            .ToList();
        var totalBacklog = backlog
            .Where(bucket => !string.Equals(bucket.Category, "Closed", StringComparison.OrdinalIgnoreCase))
            .Sum(bucket => bucket.Count);

        // 2) 状态停留时长：AP-316 迁移至存储过程 [dbo].[spBusinessMetrics_GetStatusDwell]。
        var dwellRows = await StoredProcedureQuery.QueryAsync<DwellRow>(
            _connectionString,
            "spBusinessMetrics_GetStatusDwell",
            new { FromUtc = fromUtc, ProjectKey = key ?? string.Empty },
            cancellationToken);
        var dwell = dwellRows
            .Select(row => new StatusDwellStat(row.Status, row.SampleCount,
                Math.Round(row.AverageHours, 2), Math.Round(row.P50Hours, 2), Math.Round(row.P90Hours, 2)))
            .ToList();

        // 3) Agent 处理成功率与耗时：AP-316 迁移至存储过程 [dbo].[spBusinessMetrics_GetAgentTrend]。
        var agentRows = await StoredProcedureQuery.QueryAsync<AgentTrendRow>(
            _connectionString,
            "spBusinessMetrics_GetAgentTrend",
            new { FromUtc = fromUtc, ProjectKey = key ?? string.Empty },
            cancellationToken);
        var agentTrend = agentRows
            .Select(row => new AgentDailyTrend(
                row.Date, row.TotalRuns, row.SuccessRuns,
                row.TotalRuns > 0 ? Math.Round((double)row.SuccessRuns / row.TotalRuns, 4) : 0,
                Math.Round(row.AverageMinutes, 2)))
            .ToList();
        var agentTotal = agentTrend.Sum(item => item.TotalRuns);
        var agentSuccess = agentTrend.Sum(item => item.SuccessRuns);
        var agentAverageMinutes = agentRows.Count > 0
            ? Math.Round(agentRows.Average(row => row.AverageMinutes), 2)
            : 0;

        return new BusinessMetricsResponse(
            key, normalizedDays, nowUtc,
            dwell, backlog, totalBacklog,
            agentTrend, agentTotal, agentSuccess,
            agentTotal > 0 ? Math.Round((double)agentSuccess / agentTotal, 4) : 0,
            agentAverageMinutes);
    }
}
