using System.Threading.Channels;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Services;

/// <summary>AP-296：WorkBuddy 异步下发作业的内存队列（作业本身持久化在 WorkBuddySendJobs，重启后由 Worker 重新入队）。</summary>
public sealed class WorkBuddySendJobQueue
{
    private readonly Channel<long> _channel = Channel.CreateUnbounded<long>();

    public void Enqueue(long jobId) => _channel.Writer.TryWrite(jobId);

    public IAsyncEnumerable<long> ReadAllAsync(CancellationToken cancellationToken)
        => _channel.Reader.ReadAllAsync(cancellationToken);
}

/// <summary>AP-296：创建异步下发作业并立即返回作业快照（POST /api/workbuddy/send 不再同步等待 WorkBuddy 执行）。</summary>
public sealed class WorkBuddySendJobService(AppDbContext db, WorkBuddySendJobQueue queue)
{
    private const int MaxInstructionLength = 1000;
    private const int MaxAgentNameLength = 120;
    private const string DefaultAgentName = "Work Buddy";

    public async Task<WorkBuddySendJobDto> EnqueueAsync(
        WorkBuddySendRequest request,
        int userId,
        string redirectUri,
        CancellationToken cancellationToken)
    {
        var content = (request.Content ?? string.Empty).Trim();
        if (content.Length == 0)
            throw new DomainException("请填写要发送给本机 WorkBuddy 的任务指令。");
        if (content.Length > MaxInstructionLength)
            throw new DomainException($"任务指令最多 {MaxInstructionLength} 个字符。");
        var agentName = string.IsNullOrWhiteSpace(request.AgentName) ? DefaultAgentName : request.AgentName.Trim();
        if (agentName.Length > MaxAgentNameLength) throw new DomainException("Agent 名称最多 120 个字符。");

        var job = new WorkBuddySendJob
        {
            AgentName = agentName,
            Content = content,
            RedirectUri = redirectUri,
            Status = WorkBuddySendJob.StatusPending,
            CreatedByUserId = userId,
            CreatedAtUtc = DateTime.UtcNow,
        };
        db.WorkBuddySendJobs.Add(job);
        await db.SaveChangesAsync(cancellationToken);
        queue.Enqueue(job.Id);
        return ToDto(job);
    }

    public async Task<WorkBuddySendJobDto?> GetAsync(long id, CancellationToken cancellationToken)
    {
        var job = await db.WorkBuddySendJobs.AsNoTracking().SingleOrDefaultAsync(item => item.Id == id, cancellationToken);
        return job is null ? null : ToDto(job);
    }

    public static WorkBuddySendJobDto ToDto(WorkBuddySendJob job)
        => new(
            job.Id,
            job.AgentName,
            job.Status,
            job.Mode,
            job.MessageId,
            job.RequestId,
            job.CommandId,
            job.Queued,
            job.Result,
            job.Error,
            job.CreatedAtUtc,
            job.StartedAtUtc,
            job.FinishedAtUtc);
}

/// <summary>AP-296：后台执行单个 WorkBuddy 下发作业，带独立超时并回写结果；异常统一转为作业失败原因。</summary>
public sealed class WorkBuddySendJobProcessor(
    AppDbContext db,
    WorkBuddyOpenPlatformService workBuddy,
    IOptions<AgentPilotOptions> options,
    ILogger<WorkBuddySendJobProcessor> logger)
{
    public async Task ProcessAsync(long jobId, CancellationToken stoppingToken)
    {
        var job = await db.WorkBuddySendJobs.SingleOrDefaultAsync(item => item.Id == jobId, stoppingToken);
        if (job is null || job.Status != WorkBuddySendJob.StatusPending) return;

        job.Status = WorkBuddySendJob.StatusRunning;
        job.StartedAtUtc = DateTime.UtcNow;
        job.Attempts += 1;
        await db.SaveChangesAsync(stoppingToken);

        var timeoutSeconds = Math.Max(1, options.Value.WorkBuddySendJobTimeoutSeconds);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(stoppingToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(timeoutSeconds));
        try
        {
            var result = await workBuddy.SendMessageAsync(
                new WorkBuddySendRequest(job.Content, job.AgentName),
                job.CreatedByUserId,
                job.RedirectUri,
                timeout.Token);
            job.Status = WorkBuddySendJob.StatusSucceeded;
            job.Mode = result.Mode;
            job.MessageId = result.MessageId;
            job.RequestId = result.RequestId;
            job.CommandId = result.CommandId;
            job.Queued = result.Queued;
            job.Result = result.Result;
            job.Error = result.Error;
        }
        catch (OperationCanceledException) when (timeout.IsCancellationRequested && !stoppingToken.IsCancellationRequested)
        {
            job.Status = WorkBuddySendJob.StatusFailed;
            job.Error = $"后台任务执行超时（超过 {timeoutSeconds} 秒仍未完成），已标记失败。";
        }
        catch (DomainException exception)
        {
            job.Status = WorkBuddySendJob.StatusFailed;
            job.Error = exception.Message;
        }
        catch (OperationCanceledException)
        {
            // 服务停止：保留 Running/Pending 状态，下次启动由 Worker 重新入队。
            throw;
        }
        catch (Exception exception)
        {
            logger.LogWarning(exception, "WorkBuddy send job {JobId} failed unexpectedly.", jobId);
            job.Status = WorkBuddySendJob.StatusFailed;
            job.Error = "内部错误：" + exception.Message;
        }
        job.FinishedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(CancellationToken.None);
    }
}

/// <summary>AP-296：WorkBuddy 异步下发后台工作器：启动时恢复未完成作业，随后消费队列逐条执行。</summary>
public sealed class WorkBuddySendWorker(
    IServiceScopeFactory scopeFactory,
    WorkBuddySendJobQueue queue,
    ILogger<WorkBuddySendWorker> logger) : BackgroundService
{
    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        await RecoverPendingAsync(stoppingToken);
        try
        {
            await foreach (var jobId in queue.ReadAllAsync(stoppingToken))
            {
                try
                {
                    await using var scope = scopeFactory.CreateAsyncScope();
                    var processor = scope.ServiceProvider.GetRequiredService<WorkBuddySendJobProcessor>();
                    await processor.ProcessAsync(jobId, stoppingToken);
                }
                catch (OperationCanceledException) when (stoppingToken.IsCancellationRequested)
                {
                    break;
                }
                catch (Exception exception)
                {
                    logger.LogWarning(exception, "WorkBuddy send job {JobId} worker iteration failed.", jobId);
                }
            }
        }
        catch (OperationCanceledException)
        {
            // 正常停止。
        }
    }

    private async Task RecoverPendingAsync(CancellationToken cancellationToken)
    {
        try
        {
            await using var scope = scopeFactory.CreateAsyncScope();
            var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();
            var stale = await db.WorkBuddySendJobs
                .Where(job => job.Status == WorkBuddySendJob.StatusPending || job.Status == WorkBuddySendJob.StatusRunning)
                .OrderBy(job => job.Id)
                .Take(100)
                .ToListAsync(cancellationToken);
            foreach (var job in stale)
            {
                if (job.Status == WorkBuddySendJob.StatusRunning)
                {
                    // 上次进程异常退出遗留的 Running 作业重置为 Pending 后重放（ReportCommand 均为幂等记录）。
                    job.Status = WorkBuddySendJob.StatusPending;
                    job.StartedAtUtc = null;
                }
                queue.Enqueue(job.Id);
            }
            if (stale.Count > 0)
            {
                await db.SaveChangesAsync(cancellationToken);
                logger.LogInformation("Recovered {Count} pending WorkBuddy send jobs.", stale.Count);
            }
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogWarning(exception, "Recovering pending WorkBuddy send jobs failed.");
        }
    }
}
