using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>全局设置页 API 日志列表查询：按时间范围、方法、结果与关键字检索单条请求记录。</summary>
public sealed class ApiLogService(
    AppDbContext db,
    ILogger<ApiLogService>? logger = null,
    IAppCache? cache = null)
{
    // AP-318：单批删除上限，控制事务日志与锁升级，避免一次性删除十万级日志行阻塞其他请求。
    private const int DeleteBatchSize = 5000;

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

        // AP-318：24h/7d/30d 窗口已包含今日全部记录，直接把 callsToday 合并进同一次聚合查询，
        // 省去一次全表 COUNT 往返；1h 窗口则仍按全日独立统计，保持口径不变。
        var todayStartMs = new DateTimeOffset(now.Year, now.Month, now.Day, 0, 0, 0, TimeSpan.Zero)
            .ToUnixTimeMilliseconds();
        var canMergeCallsToday = normalizedRange != "1h";
        var stats = await query.GroupBy(_ => 1).Select(group => new
        {
            Total = group.LongCount(),
            Failed = group.LongCount(log => !log.Succeeded),
            Average = group.Average(log => (double?)log.DurationMs) ?? 0,
            CallsToday = canMergeCallsToday
                ? group.LongCount(log => log.RequestedAtUnixMs >= todayStartMs)
                : 0L
        }).FirstOrDefaultAsync(cancellationToken);

        var callsToday = canMergeCallsToday
            ? stats?.CallsToday ?? 0
            : await db.ApiLogs.AsNoTracking()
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
        await DeletePayloadsBatchedAsync("WHERE l.[RequestedAtUnixMs] < @Cutoff", cutoff, cancellationToken);
        var deleted = await DeleteLogsBatchedAsync("WHERE [RequestedAtUnixMs] < @Cutoff", cutoff, cancellationToken);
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

        if (normalizedRange == "all" && !mcpOnly)
        {
            // AP-318：清空全部时两表均无外键引用，TRUNCATE 最小日志、秒级完成，
            // 替代线上单次删除十万级主表 + 正文表（avg 5634ms / p95 6060ms）。
            // AP-359：两条 TRUNCATE 放进同一个显式事务（第二条失败时第一条一起回滚，不会留下
            // 「正文表已清空、主表还在」的半成品）；TRUNCATE 不可用时降级分批 DELETE 并记录降级原因。
            var deletedAll = await db.Database
                .SqlQueryRaw<long>("SELECT COUNT_BIG(*) AS [Value] FROM [system].[ApiLogs]")
                .FirstOrDefaultAsync(cancellationToken);
            try
            {
                await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
                await db.Database.ExecuteSqlRawAsync(
                    "TRUNCATE TABLE [system].[ApiLogPayloads]; TRUNCATE TABLE [system].[ApiLogs];",
                    cancellationToken);
                await transaction.CommitAsync(cancellationToken);
                await InvalidateLogsCacheAsync();
                return new ApiLogCleanupResult("all", deletedAll, scope);
            }
            catch (SqlException exception)
            {
                // 权限不足或存在架构级引用导致 TRUNCATE 不可用时，回退到分批 DELETE（未提交的事务已在释放时回滚）。
                logger?.LogWarning(
                    exception,
                    "API log TRUNCATE failed; falling back to batched DELETE.");
            }
        }

        if (normalizedRange == "all")
        {
            // AP-296：先清理正文表，避免留下孤儿行；AP-318：按批删除控制事务日志与锁竞争。
            await DeletePayloadsBatchedAsync(
                mcpOnly ? "WHERE l.[McpMethod] IS NOT NULL" : string.Empty,
                0,
                cancellationToken);
            var deletedAll = await DeleteLogsBatchedAsync(
                mcpOnly ? "WHERE [McpMethod] IS NOT NULL" : string.Empty,
                0,
                cancellationToken);
            await InvalidateLogsCacheAsync();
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
        await DeletePayloadsBatchedAsync(
            mcpOnly
                ? "WHERE l.[McpMethod] IS NOT NULL AND l.[RequestedAtUnixMs] < @Cutoff"
                : "WHERE l.[RequestedAtUnixMs] < @Cutoff",
            cutoff,
            cancellationToken);
        var deleted = await DeleteLogsBatchedAsync(
            mcpOnly
                ? "WHERE [McpMethod] IS NOT NULL AND [RequestedAtUnixMs] < @Cutoff"
                : "WHERE [RequestedAtUnixMs] < @Cutoff",
            cutoff,
            cancellationToken);
        await InvalidateLogsCacheAsync();
        return new ApiLogCleanupResult(normalizedRange, deleted, scope);
    }

    /// <summary>
    /// AP-359：ClearAsync 走 ExecuteSqlRaw 直接改表，不经过 SaveChangesAsync 的缓存失效钩子，
    /// 这里手动递增 logs 作用域版本号（性能页等日志读缓存立即失效）。
    /// </summary>
    private async Task InvalidateLogsCacheAsync()
    {
        if (cache is not null) await cache.BumpScopesAsync([CacheScopes.Logs]);
    }

    private async Task<long> DeletePayloadsBatchedAsync(
        string whereClause,
        long cutoff,
        CancellationToken cancellationToken)
    {
        var sql = $"DELETE TOP ({DeleteBatchSize}) p FROM [system].[ApiLogPayloads] AS p "
            + "INNER JOIN [system].[ApiLogs] AS l ON l.[Id] = p.[ApiLogId] "
            + whereClause;
        return await DeleteBatchedAsync(sql, cutoff, cancellationToken);
    }

    private async Task<long> DeleteLogsBatchedAsync(
        string whereClause,
        long cutoff,
        CancellationToken cancellationToken)
    {
        var sql = $"DELETE TOP ({DeleteBatchSize}) FROM [system].[ApiLogs] " + whereClause;
        return await DeleteBatchedAsync(sql, cutoff, cancellationToken);
    }

    private async Task<long> DeleteBatchedAsync(
        string sql,
        long cutoff,
        CancellationToken cancellationToken)
    {
        long total = 0;
        while (true)
        {
            var affected = await db.Database.ExecuteSqlRawAsync(
                sql, new object[] { new SqlParameter("@Cutoff", cutoff) }, cancellationToken);
            if (affected <= 0) return total;
            total += affected;
            if (affected < DeleteBatchSize) return total;
        }
    }
}
