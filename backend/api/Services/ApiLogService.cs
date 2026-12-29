using AgentPilot.Api.Contracts;
using AgentPilot.Api.Models;
using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>全局设置页 API 日志列表查询：按时间范围、方法、结果与关键字检索单条请求记录。</summary>
public sealed class ApiLogService(AppDbContext db)
{
    public async Task<ApiLogPageResponse> GetAsync(
        string? range,
        string? method,
        string? result,
        string? search,
        string? sortBy,
        string? sortDir,
        int page,
        int pageSize,
        CancellationToken cancellationToken,
        string? mcp = null)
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

        var query = db.ApiLogs.AsNoTracking()
            .Where(log => log.RequestedAtUnixMs >= from.ToUnixTimeMilliseconds());

        // AP-192：mcp=true/mcp 只看 MCP 调用记录；mcp=tools 只看真正调用了工具（tools/call）的记录。
        var normalizedMcp = (mcp ?? string.Empty).Trim().ToLowerInvariant();
        switch (normalizedMcp)
        {
            case "true":
            case "mcp":
                query = query.Where(log => log.McpMethod != null);
                break;
            case "tools":
                query = query.Where(log => log.McpTool != null);
                break;
        }

        var methodFilter = (method ?? string.Empty).Trim().ToUpperInvariant();
        if (methodFilter.Length > 0)
            query = query.Where(log => log.Method == methodFilter);

        switch ((result ?? string.Empty).Trim().ToLowerInvariant())
        {
            case "success":
                query = query.Where(log => log.Succeeded);
                break;
            case "failed":
                query = query.Where(log => !log.Succeeded);
                break;
        }

        var term = (search ?? string.Empty).Trim();
        if (term.Length > 0)
            query = query.Where(log => log.Path.Contains(term) ||
                (log.QueryString != null && log.QueryString.Contains(term)) ||
                (log.RouteTemplate != null && log.RouteTemplate.Contains(term)) ||
                // AP-192：关键字也能直接搜 MCP 工具名与 JSON-RPC 方法。
                (log.McpTool != null && log.McpTool.Contains(term)) ||
                (log.McpMethod != null && log.McpMethod.Contains(term)) ||
                // AP-287：按调用者身份搜索。
                (log.CallerIdentity != null && log.CallerIdentity.Contains(term)));

        // 单次往返拿到筛选后的聚合统计，避免为列表额外再查 4 次库。
        var stats = await query.GroupBy(_ => 1).Select(group => new
        {
            Total = group.LongCount(),
            Failed = group.LongCount(log => !log.Succeeded),
            Average = group.Average(log => (double?)log.DurationMs) ?? 0
        }).FirstOrDefaultAsync(cancellationToken);

        var todayStartMs = new DateTimeOffset(now.Year, now.Month, now.Day, 0, 0, 0, TimeSpan.Zero)
            .ToUnixTimeMilliseconds();
        var callsToday = await db.ApiLogs.AsNoTracking()
            .CountAsync(log => log.RequestedAtUnixMs >= todayStartMs, cancellationToken);

        // AP-277：分页归一化走公共 Paging。
        (page, pageSize) = Paging.Normalize(page, pageSize);
        var total = stats?.Total ?? 0;
        var totalPages = Paging.TotalPages(total, pageSize);
        page = Math.Min(page, totalPages);

        // AP-170: 日志表格所有列均支持点击表头排序（sortBy 指定列、sortDir 指定升/降序），默认按时间倒序。
        var descending = !string.Equals((sortDir ?? "desc").Trim(), "asc", StringComparison.OrdinalIgnoreCase);
        var ordered = (sortBy ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "method" => OrderBy(query, log => log.Method, descending),
            "path" or "route" => OrderBy(query, log => log.RouteTemplate ?? log.Path, descending),
            "status" or "statuscode" => OrderBy(query, log => log.StatusCode, descending),
            "duration" or "durationms" => OrderBy(query, log => log.DurationMs, descending),
            // AP-247：按响应体大小排序。
            "size" or "responsebytes" or "responsesize" => OrderBy(query, log => log.ResponseBytes, descending),
            "query" or "querystring" => OrderBy(query, log => log.QueryString, descending),
            // AP-192：MCP 调用日志面板按工具名/方法排序。
            "mcptool" or "tool" => OrderBy(query, log => log.McpTool, descending),
            "mcpmethod" or "rpcmethod" => OrderBy(query, log => log.McpMethod, descending),
            "caller" or "calleridentity" => OrderBy(query, log => log.CallerIdentity, descending),
            "time" or "requestedatutc" => OrderBy(query, log => log.RequestedAtUnixMs, descending),
            _ => OrderBy(query, log => log.RequestedAtUnixMs, true)
        };

        var items = await ordered
            .ThenBy(log => log.Id)
            .Skip(Paging.Skip(page, pageSize))
            .Take(pageSize)
            .Select(log => new ApiLogItem(
                log.Id,
                log.RequestedAtUtc,
                log.Method,
                log.Path,
                log.QueryString,
                log.RouteTemplate,
                log.StatusCode,
                log.DurationMs,
                log.ResponseBytes,
                log.Succeeded,
                log.McpMethod,
                log.McpTool,
                log.CallerIdentity))
            .ToListAsync(cancellationToken);

        return new ApiLogPageResponse(
            items,
            total,
            page,
            pageSize,
            totalPages,
            new ApiLogStats(
                total,
                stats?.Failed ?? 0,
                Math.Round(stats?.Average ?? 0, 1),
                callsToday));
    }

    /// <summary>AP-272：按需读取单条 MCP 日志正文，避免列表接口传输大字段。</summary>
    public async Task<ApiLogPayloadResponse?> GetPayloadAsync(long id, CancellationToken cancellationToken)
    {
        // AP-296：新日志的正文存放在 ApiLogPayloads；旧日志仍回退读 ApiLogs 内联列。
        var payload = await db.ApiLogPayloads.AsNoTracking()
            .Where(item => item.ApiLogId == id)
            .Select(item => new { item.RequestBody, item.ResponseBody })
            .FirstOrDefaultAsync(cancellationToken);
        if (payload is not null)
            return new ApiLogPayloadResponse(id, payload.RequestBody, payload.ResponseBody);
        var legacy = await db.ApiLogs.AsNoTracking()
            .Where(log => log.Id == id && log.McpMethod != null)
            .Select(log => new { log.RequestBody, log.ResponseBody })
            .FirstOrDefaultAsync(cancellationToken);
        return legacy is null ? null : new ApiLogPayloadResponse(id, legacy.RequestBody, legacy.ResponseBody);
    }

    /// <summary>
    /// AP-296：按保留天数清理过期 API 日志（先删正文表再删主表），由后台保留期任务定时调用。
    /// retentionDays &lt;= 0 表示关闭自动清理。
    /// </summary>
    public async Task<ApiLogCleanupResult> PurgeExpiredAsync(int retentionDays, CancellationToken cancellationToken)
    {
        if (retentionDays <= 0) return new ApiLogCleanupResult("retention", 0, "all");
        var cutoff = DateTimeOffset.UtcNow.AddDays(-retentionDays).ToUnixTimeMilliseconds();
        await db.Database.ExecuteSqlInterpolatedAsync($"""
            DELETE p FROM [system].[ApiLogPayloads] AS p
            INNER JOIN [system].[ApiLogs] AS l ON l.[Id] = p.[ApiLogId]
            WHERE l.[RequestedAtUnixMs] < {cutoff}
            """, cancellationToken);
        var deleted = await db.ApiLogs
            .Where(log => log.RequestedAtUnixMs < cutoff)
            .ExecuteDeleteAsync(cancellationToken);
        return new ApiLogCleanupResult("retention", deleted, "api");
    }

    private static IOrderedQueryable<ApiLog> OrderBy<TKey>(
        IQueryable<ApiLog> query,
        System.Linq.Expressions.Expression<Func<ApiLog, TKey>> keySelector,
        bool descending)
        => descending ? query.OrderByDescending(keySelector) : query.OrderBy(keySelector);

    /// <summary>
    /// AP-182：清理 API 日志。range=all 清空全部；传 1h/7d/30d/24h 时删除该时间点之前的历史记录。
    /// AP-198：mcp 为 true/mcp 时只清理 MCP 调用记录（McpMethod 非空），普通 API 日志不受影响。
    /// </summary>
    public async Task<ApiLogCleanupResult> ClearAsync(string? range, CancellationToken cancellationToken, string? mcp = null)
    {
        var normalizedRange = (range ?? "all").Trim().ToLowerInvariant();
        var normalizedMcp = (mcp ?? string.Empty).Trim().ToLowerInvariant();
        var mcpOnly = normalizedMcp is "true" or "mcp";
        var scope = mcpOnly ? "mcp" : "api";

        IQueryable<ApiLog> target = db.ApiLogs;
        if (mcpOnly)
            target = target.Where(log => log.McpMethod != null);

        if (normalizedRange == "all")
        {
            // AP-296：先清理正文表，避免留下孤儿行。
            if (mcpOnly)
                await db.Database.ExecuteSqlRawAsync(
                    "DELETE p FROM [system].[ApiLogPayloads] AS p INNER JOIN [system].[ApiLogs] AS l ON l.[Id] = p.[ApiLogId] WHERE l.[McpMethod] IS NOT NULL",
                    cancellationToken);
            else
                await db.ApiLogPayloads.ExecuteDeleteAsync(cancellationToken);
            var deletedAll = await target.ExecuteDeleteAsync(cancellationToken);
            return new ApiLogCleanupResult("all", deletedAll, scope);
        }

        var now = DateTimeOffset.UtcNow;
        var from = normalizedRange switch
        {
            "1h" => now.AddHours(-1),
            "7d" => now.AddDays(-7),
            "30d" => now.AddDays(-30),
            _ => now.AddHours(-24)
        };
        var cutoff = from.ToUnixTimeMilliseconds();
        if (mcpOnly)
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                DELETE p FROM [system].[ApiLogPayloads] AS p
                INNER JOIN [system].[ApiLogs] AS l ON l.[Id] = p.[ApiLogId]
                WHERE l.[McpMethod] IS NOT NULL AND l.[RequestedAtUnixMs] < {cutoff}
                """, cancellationToken);
        else
            await db.Database.ExecuteSqlInterpolatedAsync($"""
                DELETE p FROM [system].[ApiLogPayloads] AS p
                INNER JOIN [system].[ApiLogs] AS l ON l.[Id] = p.[ApiLogId]
                WHERE l.[RequestedAtUnixMs] < {cutoff}
                """, cancellationToken);
        var deleted = await target
            .Where(log => log.RequestedAtUnixMs < cutoff)
            .ExecuteDeleteAsync(cancellationToken);
        return new ApiLogCleanupResult(normalizedRange, deleted, scope);
    }
}
