using System.Threading.Channels;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-346：异步批量写入数据库对象执行样本，避免统计写入增加业务请求耗时。
/// </summary>
public sealed class DatabaseObjectExecutionLogWriter(
    IServiceScopeFactory scopeFactory,
    ILogger<DatabaseObjectExecutionLogWriter> logger) : BackgroundService
{
    private const int MaxQueueSize = 4000;
    private const int MaxBatchSize = 200;
    private static readonly TimeSpan FlushInterval = TimeSpan.FromMilliseconds(500);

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
        try
        {
            while (await timer.WaitForNextTickAsync(stoppingToken))
                await DrainAsync(stoppingToken);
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
