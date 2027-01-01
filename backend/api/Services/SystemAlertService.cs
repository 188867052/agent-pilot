using System.Text;
using System.Text.Json;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-296 告警评估上下文：由后台 Worker 每轮采集后传入（日志丢弃增量、是否重启）。
/// </summary>
public sealed record SystemAlertEvaluationContext(
    long DroppedLogDelta,
    bool RestartDetected,
    DateTime? ProcessStartedAtUtc = null);

/// <summary>
/// AP-296：告警规则最小闭环。按分钟评估以下规则并写入 SystemAlerts（同类告警冷却期内不重复）：
/// 慢调用数量、失败率、日志队列丢弃、服务重启、数据库事务日志/数据文件占比；可选 Webhook 通知。
/// AP-347 去噪：同类告警未确认期间只保留一条并原地更新（次数 / 最近发生时间 / 最新详情）；
/// 慢调用、失败率、数据库增长这类「状态型」规则条件消失后自动标记为已恢复（resolved）；
/// 由发布（ReleaseLogs 窗口内）解释的重启不再产生告警。
/// </summary>
public sealed class SystemAlertService(
    AppDbContext db,
    IOptions<AgentPilotOptions> options,
    IHttpClientFactory? httpClientFactory = null,
    ILogger<SystemAlertService>? logger = null)
{
    private const long SlowThresholdMs = 1000;
    public const string TypeSlowCalls = "slow_calls";
    public const string TypeHighFailureRate = "high_failure_rate";
    public const string TypeLogDropped = "log_dropped";
    public const string TypeServiceRestart = "service_restart";
    public const string TypeDatabaseGrowth = "database_growth";

    /// <summary>AP-347：发布结束后多久内的服务重启视为发布触发的正常重启。</summary>
    public static readonly TimeSpan ReleaseRestartWindow = TimeSpan.FromMinutes(15);

    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web);

    public async Task<IReadOnlyList<SystemAlert>> EvaluateAsync(
        SystemAlertEvaluationContext context,
        CancellationToken cancellationToken)
    {
        var settings = options.Value;
        var now = DateTime.UtcNow;
        var cooldown = TimeSpan.FromMinutes(Math.Max(0, settings.AlertCooldownMinutes));
        var created = new List<SystemAlert>();

        if (context.RestartDetected)
        {
            var release = await FindReleaseForRestartAsync(now, cancellationToken);
            if (release is not null)
            {
                // AP-347：发布窗口内的重启是可预期的发布重启，由 Release 日志追溯，不再刷告警。
                logger?.LogInformation(
                    "AP-347: service restart at {Now:O} is explained by release {Release} ({Project}); no service_restart alert raised.",
                    now, release.ReleaseId ?? "(no release id)", release.ProjectName);
            }
            else
            {
                var alert = await RaiseIfNotCoolingAsync(
                    TypeServiceRestart,
                    "info",
                    "服务已重启",
                    $"Agent Pilot 服务于 {now:yyyy-MM-dd HH:mm:ss} UTC 重新启动" +
                    (context.ProcessStartedAtUtc is { } started ? $"（进程启动时间 {started:HH:mm:ss} UTC）" : string.Empty) +
                    "，未匹配到 15 分钟内的发布记录，请确认是否异常退出。",
                    cooldown, now, cancellationToken);
                if (alert is not null) created.Add(alert);
            }
        }

        // 1) 窗口内 API 调用指标：一次分组查询拿到调用量、失败数、慢调用数。
        var fromMs = new DateTimeOffset(now).AddMinutes(-Math.Max(1, settings.AlertWindowMinutes)).ToUnixTimeMilliseconds();
        var stats = await db.ApiLogs.AsNoTracking()
            .Where(log => log.RequestedAtUnixMs >= fromMs)
            .GroupBy(_ => 1)
            .Select(group => new
            {
                Total = group.LongCount(),
                Failed = group.LongCount(log => !log.Succeeded),
                Slow = group.LongCount(log => log.DurationMs >= SlowThresholdMs),
                MaxMs = group.Max(log => log.DurationMs)
            })
            .FirstOrDefaultAsync(cancellationToken);

        var slowTriggered = false;
        var failureTriggered = false;
        if (stats is not null)
        {
            if (settings.AlertSlowCallsThreshold > 0 && stats.Slow >= settings.AlertSlowCallsThreshold)
            {
                slowTriggered = true;
                var alert = await RaiseIfNotCoolingAsync(
                    TypeSlowCalls,
                    "warning",
                    "慢调用数量超过阈值",
                    $"最近 {settings.AlertWindowMinutes} 分钟内出现 {stats.Slow} 次 ≥1s 的慢调用（阈值 {settings.AlertSlowCallsThreshold} 次），最长 {stats.MaxMs} ms。",
                    cooldown, now, cancellationToken);
                if (alert is not null) created.Add(alert);
            }

            var failureRate = stats.Total == 0 ? 0 : stats.Failed * 100.0 / stats.Total;
            if (settings.AlertFailureMinCalls > 0
                && stats.Total >= settings.AlertFailureMinCalls
                && failureRate > settings.AlertFailureRatePercent)
            {
                failureTriggered = true;
                var alert = await RaiseIfNotCoolingAsync(
                    TypeHighFailureRate,
                    "critical",
                    "接口失败率超过阈值",
                    $"最近 {settings.AlertWindowMinutes} 分钟内调用 {stats.Total} 次、失败 {stats.Failed} 次，失败率 {failureRate:F1}%（阈值 {settings.AlertFailureRatePercent}%）。",
                    cooldown, now, cancellationToken);
                if (alert is not null) created.Add(alert);
            }
        }
        await ResolveWhenClearedAsync(TypeSlowCalls, settings.AlertSlowCallsThreshold > 0 && !slowTriggered, now, cancellationToken);
        await ResolveWhenClearedAsync(TypeHighFailureRate, settings.AlertFailureMinCalls > 0 && !failureTriggered, now, cancellationToken);

        // 日志丢弃属于事件型告警：不自动恢复，由人工确认后留档。
        if (settings.AlertDroppedLogsThreshold > 0 && context.DroppedLogDelta >= settings.AlertDroppedLogsThreshold)
        {
            var alert = await RaiseIfNotCoolingAsync(
                TypeLogDropped,
                "warning",
                "API 日志队列出现丢弃",
                $"自上次检查以来 API 日志队列已满并丢弃 {context.DroppedLogDelta} 条样本（阈值 {settings.AlertDroppedLogsThreshold}），请检查写入压力或数据库健康。",
                cooldown, now, cancellationToken);
            if (alert is not null) created.Add(alert);
        }

        // 4) 数据库文件增长：事务日志与数据文件大小占比。
        bool? growthTriggered = null;
        if (settings.AlertDbLogRatioPercent > 0)
        {
            try
            {
                var files = await db.Database.SqlQueryRaw<DatabaseFileRow>("""
                    SELECT
                        CAST(ISNULL(SUM(CASE WHEN [type] = 0 THEN [size] ELSE 0 END), 0) * 8 AS BIGINT) AS [DataKb],
                        CAST(ISNULL(SUM(CASE WHEN [type] = 1 THEN [size] ELSE 0 END), 0) * 8 AS BIGINT) AS [LogKb]
                    FROM sys.database_files
                    """).ToListAsync(cancellationToken);
                var row = files.FirstOrDefault();
                if (row is not null && row.DataKb > 0 && row.LogKb > 0)
                {
                    var ratio = row.LogKb * 100.0 / row.DataKb;
                    growthTriggered = ratio >= settings.AlertDbLogRatioPercent;
                    if (growthTriggered == true)
                    {
                        var alert = await RaiseIfNotCoolingAsync(
                            TypeDatabaseGrowth,
                            "warning",
                            "数据库事务日志相对数据文件过大",
                            $"事务日志 {FormatBytes(row.LogKb * 1024)} / 数据文件 {FormatBytes(row.DataKb * 1024)}，占比 {ratio:F1}%（阈值 {settings.AlertDbLogRatioPercent}%）。" +
                            "若数据库为 FULL 恢复模式且未做事务日志备份，日志会持续增长无法截断：可改为 SIMPLE 恢复模式或建立定时日志备份后执行 DBCC SHRINKFILE 收缩。",
                            cooldown, now, cancellationToken);
                        if (alert is not null) created.Add(alert);
                    }
                }
            }
            catch (Exception exception) when (exception is not OperationCanceledException)
            {
                logger?.LogWarning(exception, "Checking database growth alert failed.");
            }
        }
        await ResolveWhenClearedAsync(TypeDatabaseGrowth, growthTriggered == false, now, cancellationToken);

        if (created.Count > 0) await NotifyWebhookAsync(created, cancellationToken);
        return created;
    }

    /// <summary>AP-347：状态型规则条件消失后，把该类型仍处于未确认的告警自动置为已恢复。</summary>
    private async Task ResolveWhenClearedAsync(string type, bool cleared, DateTime now, CancellationToken cancellationToken)
    {
        if (!cleared) return;
        await db.SystemAlerts
            .Where(alert => alert.Type == type && alert.Status == SystemAlert.StatusOpen)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(alert => alert.Status, SystemAlert.StatusResolved)
                .SetProperty(alert => alert.ResolvedAtUtc, now), cancellationToken);
    }

    private async Task<ReleaseRestartMatch?> FindReleaseForRestartAsync(DateTime now, CancellationToken cancellationToken)
        => await db.ReleaseLogs.AsNoTracking()
            .Where(log => log.StartedAtUtc <= now.AddMinutes(1) && log.FinishedAtUtc >= now - ReleaseRestartWindow)
            .OrderByDescending(log => log.FinishedAtUtc)
            .Select(log => new ReleaseRestartMatch(log.ProjectName, log.ReleaseId))
            .FirstOrDefaultAsync(cancellationToken);

    private async Task<SystemAlert?> RaiseIfNotCoolingAsync(
        string type,
        string severity,
        string title,
        string message,
        TimeSpan cooldown,
        DateTime now,
        CancellationToken cancellationToken)
    {
        // AP-347 / AP-379：仅状态型规则合并同一类型的未确认告警（原地更新并累计发生次数）；
        // 事件型（服务重启 / 日志丢弃）保留每次事件的独立时间线，不受 open 合并与冷却抑制。
        if (MergesDuplicates(type))
        {
            var open = await db.SystemAlerts
                .Where(alert => alert.Type == type && alert.Status == SystemAlert.StatusOpen)
                .OrderBy(alert => alert.Id)
                .ToListAsync(cancellationToken);
            if (open.Count > 0)
            {
                var keep = open[0];
                keep.Severity = severity;
                keep.Title = Truncate(title, 200);
                keep.Message = Truncate(message, 1000);
                keep.OccurrenceCount = Math.Max(1, keep.OccurrenceCount) + 1;
                keep.LastOccurredAtUtc = now;
                // 历史遗留的重复未确认告警（AP-347 之前每 30 分钟新建一条）合并为一条，其余标记已恢复。
                foreach (var duplicate in open.Skip(1))
                {
                    duplicate.Status = SystemAlert.StatusResolved;
                    duplicate.ResolvedAtUtc = now;
                }
                await db.SaveChangesAsync(cancellationToken);
                return null;
            }

            if (cooldown > TimeSpan.Zero)
            {
                var since = now - cooldown;
                var exists = await db.SystemAlerts.AsNoTracking()
                    .AnyAsync(alert => alert.Type == type && alert.CreatedAtUtc >= since, cancellationToken);
                if (exists) return null;
            }
        }

        var entity = new SystemAlert
        {
            Type = type,
            Severity = severity,
            Title = Truncate(title, 200),
            Message = Truncate(message, 1000),
            Status = SystemAlert.StatusOpen,
            CreatedAtUtc = now,
            OccurrenceCount = 1,
            LastOccurredAtUtc = now,
        };
        db.SystemAlerts.Add(entity);
        await db.SaveChangesAsync(cancellationToken);
        return entity;
    }

    /// <summary>状态型规则（条件持续存在）可合并历史重复未确认告警；事件型（重启 / 日志丢弃）保留每次事件记录。</summary>
    private static bool MergesDuplicates(string type)
        => type is TypeSlowCalls or TypeHighFailureRate or TypeDatabaseGrowth;

    private async Task NotifyWebhookAsync(IReadOnlyList<SystemAlert> alerts, CancellationToken cancellationToken)
    {
        var url = options.Value.AlertWebhookUrl;
        if (string.IsNullOrWhiteSpace(url) || httpClientFactory is null) return;
        try
        {
            var client = httpClientFactory.CreateClient("alerts");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(5));
            var payload = JsonSerializer.Serialize(new
            {
                service = "agent-pilot",
                alerts = alerts.Select(alert => new
                {
                    id = alert.Id,
                    type = alert.Type,
                    severity = alert.Severity,
                    title = alert.Title,
                    message = alert.Message,
                    createdAtUtc = alert.CreatedAtUtc
                })
            }, JsonOptions);
            using var content = new StringContent(payload, Encoding.UTF8, "application/json");
            await client.PostAsync(url, content, timeout.Token);
        }
        catch (Exception exception) when (exception is not OperationCanceledException || !cancellationToken.IsCancellationRequested)
        {
            logger?.LogWarning(exception, "Delivering alert webhook failed.");
        }
    }

    private static string Truncate(string value, int max)
        => value.Length <= max ? value : value[..(max - 1)] + "…";

    private static string FormatBytes(long bytes)
    {
        if (bytes >= 1024L * 1024 * 1024) return $"{bytes / 1024.0 / 1024 / 1024:F2} GB";
        if (bytes >= 1024L * 1024) return $"{bytes / 1024.0 / 1024:F1} MB";
        if (bytes >= 1024) return $"{bytes / 1024.0:F1} KB";
        return $"{bytes} B";
    }

    private sealed class DatabaseFileRow
    {
        public long DataKb { get; set; }
        public long LogKb { get; set; }
    }

    private sealed record ReleaseRestartMatch(string ProjectName, string? ReleaseId);
}

/// <summary>AP-296：告警列表查询与确认操作。AP-347 追加合并次数、最近发生时间、自动恢复时间与 resolved 状态筛选。</summary>
public sealed class SystemAlertQueryService(AppDbContext db)
{
    public async Task<SystemAlertPageResponse> GetAsync(
        string? status,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var query = db.SystemAlerts.AsNoTracking().AsQueryable();
        var normalized = (status ?? string.Empty).Trim().ToLowerInvariant();
        if (normalized is "open" or "acknowledged" or "resolved")
            query = query.Where(alert => alert.Status == normalized);
        var total = await query.LongCountAsync(cancellationToken);
        (page, pageSize) = Paging.Normalize(page, pageSize);
        var totalPages = Paging.TotalPages((int)Math.Min(total, int.MaxValue), pageSize);
        page = Math.Min(page, totalPages);
        var items = await query
            .OrderByDescending(alert => alert.CreatedAtUtc)
            .ThenByDescending(alert => alert.Id)
            .Skip(Paging.Skip(page, pageSize))
            .Take(pageSize)
            .Select(alert => new SystemAlertDto(
                alert.Id,
                alert.Type,
                alert.Severity,
                alert.Title,
                alert.Message,
                alert.Status,
                alert.CreatedAtUtc,
                alert.AcknowledgedAtUtc,
                alert.AcknowledgedBy,
                alert.OccurrenceCount,
                alert.LastOccurredAtUtc,
                alert.ResolvedAtUtc))
            .ToListAsync(cancellationToken);
        var openCount = await db.SystemAlerts.AsNoTracking()
            .LongCountAsync(alert => alert.Status == SystemAlert.StatusOpen, cancellationToken);
        return new SystemAlertPageResponse(items, total, page, pageSize, totalPages, openCount, null);
    }

    public async Task<SystemAlertDto?> AcknowledgeAsync(long id, string? userName, CancellationToken cancellationToken)
    {
        var alert = await db.SystemAlerts.SingleOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (alert is null) return null;
        if (alert.Status == SystemAlert.StatusOpen)
        {
            alert.Status = SystemAlert.StatusAcknowledged;
            alert.AcknowledgedAtUtc = DateTime.UtcNow;
            alert.AcknowledgedBy = string.IsNullOrWhiteSpace(userName) ? null : userName.Trim();
            await db.SaveChangesAsync(cancellationToken);
        }
        return new SystemAlertDto(
            alert.Id, alert.Type, alert.Severity, alert.Title, alert.Message, alert.Status,
            alert.CreatedAtUtc, alert.AcknowledgedAtUtc, alert.AcknowledgedBy,
            alert.OccurrenceCount, alert.LastOccurredAtUtc, alert.ResolvedAtUtc);
    }

    public async Task<int> AcknowledgeAllAsync(string? userName, CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var name = string.IsNullOrWhiteSpace(userName) ? null : userName.Trim();
        return await db.SystemAlerts
            .Where(alert => alert.Status == SystemAlert.StatusOpen)
            .ExecuteUpdateAsync(setters => setters
                .SetProperty(alert => alert.Status, SystemAlert.StatusAcknowledged)
                .SetProperty(alert => alert.AcknowledgedAtUtc, now)
                .SetProperty(alert => alert.AcknowledgedBy, name), cancellationToken);
    }
}

/// <summary>AP-296：告警后台评估：每分钟一次，跟踪日志丢弃增量并在启动时上报服务重启事件。</summary>
public sealed class SystemAlertWorker(
    IServiceScopeFactory scopeFactory,
    ApiLogWriter logWriter,
    ILogger<SystemAlertWorker> logger) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromMinutes(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        long lastDropped = logWriter.DroppedCount;
        var restarted = true;
        var processStart = DateTime.UtcNow;
        try
        {
            // 启动后稍等 5 秒再评估，避免与启动迁移/预热争抢资源。
            await Task.Delay(TimeSpan.FromSeconds(5), stoppingToken);
            while (!stoppingToken.IsCancellationRequested)
            {
                try
                {
                    await using var scope = scopeFactory.CreateAsyncScope();
                    var service = scope.ServiceProvider.GetRequiredService<SystemAlertService>();
                    var currentDropped = logWriter.DroppedCount;
                    var delta = Math.Max(0, currentDropped - lastDropped);
                    lastDropped = currentDropped;
                    var created = await service.EvaluateAsync(
                        new SystemAlertEvaluationContext(delta, restarted, processStart),
                        stoppingToken);
                    restarted = false;
                    if (created.Count > 0)
                        logger.LogInformation("Raised {Count} system alerts.", created.Count);
                }
                catch (OperationCanceledException)
                {
                    break;
                }
                catch (Exception exception)
                {
                    logger.LogWarning(exception, "System alert evaluation failed.");
                }
                await Task.Delay(Interval, stoppingToken);
            }
        }
        catch (OperationCanceledException)
        {
            // 正常停止。
        }
    }
}
