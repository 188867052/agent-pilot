using AgentPilot.Api.Services;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-164：后台定时调度「超时未更新 In Progress 自动回退」任务。
/// 每 60 秒检查一次配置，启用时执行一次扫描；不需要任何启动参数。
/// </summary>
public sealed class StaleIssueAutomationWorker(
    IServiceScopeFactory scopeFactory,
    ILogger<StaleIssueAutomationWorker> logger) : BackgroundService
{
    private static readonly TimeSpan CheckInterval = TimeSpan.FromSeconds(60);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        while (!stoppingToken.IsCancellationRequested)
        {
            try
            {
                await Task.Delay(CheckInterval, stoppingToken);
            }
            catch (OperationCanceledException)
            {
                break;
            }

            try
            {
                using var scope = scopeFactory.CreateScope();
                var service = scope.ServiceProvider.GetRequiredService<StaleIssueAutomationService>();
                var state = await service.GetStateAsync(stoppingToken);
                if (!state.Enabled) continue;
                await service.RunAsync("auto", stoppingToken);
            }
            catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
            {
                break;
            }
            catch (Exception exception)
            {
                logger.LogError(exception, "Stale issue automation worker failed.");
            }
        }
    }
}
