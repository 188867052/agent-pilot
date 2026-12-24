using System.Threading.Channels;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Services;

/// <summary>后台批量写入请求样本，避免 SQLite 写入增加被测接口的响应耗时。</summary>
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
            FullMode = BoundedChannelFullMode.DropOldest
        });

    public bool TryEnqueue(ApiLog log) => _queue.Writer.TryWrite(log);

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
                db.ApiLogs.AddRange(batch);
                await db.SaveChangesAsync(cancellationToken);
            }
            catch (Exception exception)
            {
                logger.LogWarning(exception, "Could not flush {Count} API performance samples.", batch.Count);
            }
        }
    }
}
