using AgentPilot.Api.Infrastructure;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-296：API 日志保留期清理。启动后先清理一次，之后每小时清理一次超过
/// <see cref="AgentPilotOptions.ApiLogRetentionDays"/> 天的日志（先删 MCP 正文表再删主表）；
/// 配置为 0 或负数时关闭自动清理。
/// </summary>
public sealed class ApiLogRetentionWorker(
    IServiceScopeFactory scopeFactory,
    IOptions<AgentPilotOptions> options,
    ILogger<ApiLogRetentionWorker> logger) : BackgroundService
{
    public static readonly TimeSpan Interval = TimeSpan.FromHours(1);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        try
        {
            await RunOnceAsync(stoppingToken);
            using var timer = new PeriodicTimer(Interval);
            while (await timer.WaitForNextTickAsync(stoppingToken))
                await RunOnceAsync(stoppingToken);
        }
        catch (OperationCanceledException)
        {
            // 正常停止。
        }
    }

    private async Task RunOnceAsync(CancellationToken cancellationToken)
    {
        var days = options.Value.ApiLogRetentionDays;
        if (days <= 0) return;
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var service = scope.ServiceProvider.GetRequiredService<ApiLogService>();
            var result = await service.PurgeExpiredAsync(days, cancellationToken);
            if (result.Deleted > 0)
                logger.LogInformation("Purged {Deleted} API logs older than {Days} days.", result.Deleted, days);
        }
        catch (OperationCanceledException)
        {
            throw;
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "API log retention cleanup failed.");
        }
    }
}
