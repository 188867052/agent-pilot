using System.Threading.Channels;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Services;

/// <summary>
/// 后台批量写入请求样本，避免数据库写入增加被测接口的响应耗时。
/// AP-296：队列满时改为 DropWrite 并累计 DroppedCount（原 DropOldest 静默丢弃无法观测）；
/// 同时把 MCP 请求/响应正文拆到 ApiLogPayloads 表，ApiLogs 主表只保留轻量字段。
/// </summary>
public sealed class ApiLogWriter(
    IServiceScopeFactory scopeFactory,
    ILogger<ApiLogWriter> logger) : BackgroundService
{
    private const int MaxQueueSize = 2000;
    private const int MaxBatchSize = 100;
    private static readonly TimeSpan FlushInterval = TimeSpan.FromMilliseconds(250);

    private readonly Channel<ApiLog> _queue = Channel.CreateBounded<ApiLog>(
        new BoundedChannelOptions(MaxQueueSize)
        {
            SingleReader = true,
            SingleWriter = false,
            // AP-296：队列满时拒绝新样本并由 TryEnqueue 计数（Wait 模式下非阻塞 TryWrite 返回 false），
            // 不再静默覆盖导致丢弃不可观测。
            FullMode = BoundedChannelFullMode.Wait
        });

    private long _droppedCount;

    /// <summary>AP-296：因队列已满被丢弃的日志样本累计数（供性能页与告警读取）。</summary>
    public long DroppedCount => Interlocked.Read(ref _droppedCount);

    public bool TryEnqueue(ApiLog log)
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
            // 正常停止时仍尽力写出队列里的最后一批样本。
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
            var batch = new List<ApiLog>(MaxBatchSize);
            while (batch.Count < MaxBatchSize && _queue.Reader.TryRead(out var log))
                batch.Add(log);
            if (batch.Count == 0) return;

            try
            {
                await using var scope = scopeFactory.CreateAsyncScope();
                var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
                var pending = new List<(ApiLog Log, ApiLogPayload Payload)>();
                foreach (var log in batch)
                {
                    if (log.RequestBody is null && log.ResponseBody is null) continue;
                    pending.Add((log, new ApiLogPayload { RequestBody = log.RequestBody, ResponseBody = log.ResponseBody }));
                    log.RequestBody = null;
                    log.ResponseBody = null;
                }
                db.ApiLogs.AddRange(batch);
                // AP-296：主表与正文表同一事务提交，避免查询方看到"主表已写入但正文表尚未落库"的中间态。
                await using var transaction = await db.Database.BeginTransactionAsync(cancellationToken);
                await db.SaveChangesAsync(cancellationToken);
                if (pending.Count > 0)
                {
                    foreach (var item in pending)
                        item.Payload.ApiLogId = item.Log.Id;
                    db.ApiLogPayloads.AddRange(pending.Select(item => item.Payload));
                    await db.SaveChangesAsync(cancellationToken);
                }
                await transaction.CommitAsync(cancellationToken);
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Could not flush {Count} API performance samples.", batch.Count);
            }
        }
    }
}
