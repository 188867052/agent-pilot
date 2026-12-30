using System.Threading.Channels;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-346：异步批量写入数据库对象 / SQL 语句执行样本，避免统计写入增加业务请求耗时。
/// AP-346 追加：全部 SQL 都会产生样本，队列容量放大，并按保留期清理过期样本，避免统计表无限增长拖慢查询。
/// </summary>
public sealed class DatabaseObjectExecutionLogWriter(
    IServiceScopeFactory scopeFactory,
    ILogger<DatabaseObjectExecutionLogWriter> logger) : BackgroundService
{
    private const int MaxQueueSize = 20000;
    private const int MaxBatchSize = 500;
    private const int PruneBatchSize = 5000;
    internal static readonly TimeSpan Retention = TimeSpan.FromDays(30);
    private static readonly TimeSpan FlushInterval = TimeSpan.FromMilliseconds(500);
    private static readonly TimeSpan PruneInterval = TimeSpan.FromHours(1);
    private static readonly string PruneSql = "DELETE TOP (" + PruneBatchSize + ") FROM [system].[DatabaseObjectExecutionLogs] WHERE [ExecutedAtUnixMs] < {0}";

    private readonly Channel<DatabaseObjectExecutionLog> _queue = Channel.CreateBounded<DatabaseObjectExecutionLog>(
        new BoundedChannelOptions(MaxQueueSize)
        {
            SingleReader = true,
            SingleWriter = false,
            FullMode = BoundedChannelFullMode.Wait
        });

    private long _droppedCount;
    public long DroppedCount => Interlocked.Read(ref _droppedCount);

    public bool TryEnqueue(DatabaseObjectExecutionLog log)
    {
        if (_queue.Writer.TryWrite(log)) return true;
        Interlocked.Increment(ref _droppedCount);
        return false;
    }

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var timer = new PeriodicTimer(FlushInterval);
        var lastPruneAt = DateTimeOffset.UtcNow;
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
            {
                await DrainAsync(stoppingToken);
                if (DateTimeOffset.UtcNow - lastPruneAt >= PruneInterval)
                {
                    lastPruneAt = DateTimeOffset.UtcNow;
                    await PruneExpiredAsync(stoppingToken);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // 正常停止时仍尽力写出最后一批样本。
        }
        finally
        {
            await DrainAsync(CancellationToken.None);
        }
    }

    internal async Task<int> PruneExpiredAsync(CancellationToken cancellationToken)
    {
        try
        {
            var cutoff = DateTimeOffset.UtcNow.Subtract(Retention).ToUnixTimeMilliseconds();
            var total = 0;
            while (!cancellationToken.IsCancellationRequested)
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var removed = await db.Database.ExecuteSqlRawAsync(PruneSql, new object[] { cutoff }, cancellationToken);
                total += removed;
                if (removed < PruneBatchSize) break;
            }
            return total;
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogWarning(exception, "Could not prune expired database object performance samples.");
            return 0;
        }
    }

    private async Task DrainAsync(CancellationToken cancellationToken)
    {
        while (!cancellationToken.IsCancellationRequested)
        {
            var batch = new List<DatabaseObjectExecutionLog>(MaxBatchSize);
            while (batch.Count < MaxBatchSize && _queue.Reader.TryRead(out var log))
                batch.Add(log);
            if (batch.Count == 0) return;

            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                db.DatabaseObjectExecutionLogs.AddRange(batch);
                await db.SaveChangesAsync(cancellationToken);
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Could not flush {Count} database object performance samples.", batch.Count);
            }
        }
    }
}
