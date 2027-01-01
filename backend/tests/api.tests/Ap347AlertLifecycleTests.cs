using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Tests;

/// <summary>AP-347：系统告警去噪生命周期——合并重复未确认告警、条件恢复后自动收敛、发布重启不再告警。</summary>
public sealed class Ap347AlertLifecycleTests
{
    private static AgentPilotOptions BaseOptions() => new()
    {
        AlertWindowMinutes = 5,
        AlertSlowCallsThreshold = 2,
        AlertFailureRatePercent = 99,
        AlertFailureMinCalls = 0,
        AlertDroppedLogsThreshold = 1,
        AlertDbLogRatioPercent = 0,
        AlertCooldownMinutes = 0
    };

    private static ApiLog SlowLog(DateTimeOffset at, long durationMs = 1500) => new()
    {
        RequestedAtUtc = at,
        RequestedAtUnixMs = at.ToUnixTimeMilliseconds(),
        Method = "GET",
        Path = "/api/issues",
        StatusCode = 200,
        DurationMs = durationMs,
        Succeeded = true
    };

    [Fact]
    public async Task Evaluate_MergesRepeatedOpenAlertAndCountsOccurrences()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(SlowLog(now.AddMinutes(-2)), SlowLog(now.AddMinutes(-1)));
        await context.SaveChangesAsync();
        var service = new SystemAlertService(context, Options.Create(BaseOptions()));

        var first = await service.EvaluateAsync(new SystemAlertEvaluationContext(0, false), CancellationToken.None);
        Assert.Single(first, alert => alert.Type == SystemAlertService.TypeSlowCalls);

        for (var round = 0; round < 3; round++)
        {
            var again = await service.EvaluateAsync(new SystemAlertEvaluationContext(0, false), CancellationToken.None);
            Assert.Empty(again);
        }

        var alerts = await context.SystemAlerts.AsNoTracking().Where(alert => alert.Type == SystemAlertService.TypeSlowCalls).ToListAsync();
        var single = Assert.Single(alerts);
        Assert.Equal(SystemAlert.StatusOpen, single.Status);
        Assert.Equal(4, single.OccurrenceCount);
        Assert.NotNull(single.LastOccurredAtUtc);
        Assert.True(single.LastOccurredAtUtc >= single.CreatedAtUtc);
    }

    [Fact]
    public async Task Evaluate_AutoResolvesWhenConditionClears_AndOpensNewAlertWhenItReturns()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(SlowLog(now.AddMinutes(-2)), SlowLog(now.AddMinutes(-1)));
        await context.SaveChangesAsync();
        var service = new SystemAlertService(context, Options.Create(BaseOptions()));

        await service.EvaluateAsync(new SystemAlertEvaluationContext(0, false), CancellationToken.None);
        var opened = await context.SystemAlerts.AsNoTracking().SingleAsync(alert => alert.Type == SystemAlertService.TypeSlowCalls);
        Assert.Equal(SystemAlert.StatusOpen, opened.Status);

        // 慢调用消失（窗口内无慢日志）：自动置为已恢复。
        context.ApiLogs.RemoveRange(context.ApiLogs.Where(log => log.DurationMs >= 1000));
        await context.SaveChangesAsync();
        var cleared = await service.EvaluateAsync(new SystemAlertEvaluationContext(0, false), CancellationToken.None);
        Assert.Empty(cleared);

        await using (var verify = database.CreateContext())
        {
            var resolved = await verify.SystemAlerts.AsNoTracking().SingleAsync(alert => alert.Id == opened.Id);
            Assert.Equal(SystemAlert.StatusResolved, resolved.Status);
            Assert.NotNull(resolved.ResolvedAtUtc);
        }

        // 条件再次出现：新建一条未确认告警，历史已恢复记录保留。
        context.ApiLogs.AddRange(SlowLog(DateTimeOffset.UtcNow.AddSeconds(-20)), SlowLog(DateTimeOffset.UtcNow.AddSeconds(-10)));
        await context.SaveChangesAsync();
        var reopened = await service.EvaluateAsync(new SystemAlertEvaluationContext(0, false), CancellationToken.None);
        var fresh = Assert.Single(reopened, alert => alert.Type == SystemAlertService.TypeSlowCalls);
        Assert.Equal(SystemAlert.StatusOpen, fresh.Status);
        Assert.Equal(1, fresh.OccurrenceCount);

        await using var check = database.CreateContext();
        var slowAlerts = await check.SystemAlerts.AsNoTracking().Where(alert => alert.Type == SystemAlertService.TypeSlowCalls).OrderBy(alert => alert.Id).ToListAsync();
        Assert.Equal(2, slowAlerts.Count);
        Assert.Equal(SystemAlert.StatusResolved, slowAlerts[0].Status);
        Assert.Equal(SystemAlert.StatusOpen, slowAlerts[1].Status);
    }

    [Fact]
    public async Task Evaluate_EventTypeAlertsKeepEveryOccurrenceWithoutMerging()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var options = BaseOptions();
        options.AlertCooldownMinutes = 30;
        var service = new SystemAlertService(context, Options.Create(options));

        var first = await service.EvaluateAsync(new SystemAlertEvaluationContext(3, false), CancellationToken.None);
        var firstAlert = Assert.Single(first, alert => alert.Type == SystemAlertService.TypeLogDropped);
        var second = await service.EvaluateAsync(new SystemAlertEvaluationContext(5, false), CancellationToken.None);
        var secondAlert = Assert.Single(second, alert => alert.Type == SystemAlertService.TypeLogDropped);

        Assert.NotEqual(firstAlert.Id, secondAlert.Id);
        var alerts = await context.SystemAlerts.AsNoTracking()
            .Where(alert => alert.Type == SystemAlertService.TypeLogDropped)
            .OrderBy(alert => alert.Id).ToListAsync();
        Assert.Equal(2, alerts.Count);
        Assert.All(alerts, alert => Assert.Equal(1, alert.OccurrenceCount));
        Assert.Contains("3 条", alerts[0].Message);
        Assert.Contains("5 条", alerts[1].Message);
    }

    [Fact]
    public async Task Evaluate_RestartExplainedByRelease_DoesNotAlert_ButUnexplainedRestartDoes()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTime.UtcNow;
        var release = new ReleaseLog
        {
            ProjectName = "Agent Pilot",
            ReleaseId = "20261230T081500Z",
            PackageSizeBytes = 1_048_576,
            StartedAtUtc = now.AddMinutes(-2),
            FinishedAtUtc = now.AddMinutes(-1),
            CreatedAtUtc = now.AddMinutes(-1)
        };
        context.ReleaseLogs.Add(release);
        await context.SaveChangesAsync();
        var service = new SystemAlertService(context, Options.Create(BaseOptions()));

        var planned = await service.EvaluateAsync(new SystemAlertEvaluationContext(0, true, now.AddSeconds(-20)), CancellationToken.None);
        Assert.DoesNotContain(planned, alert => alert.Type == SystemAlertService.TypeServiceRestart);
        Assert.Equal(0, await context.SystemAlerts.AsNoTracking().CountAsync(alert => alert.Type == SystemAlertService.TypeServiceRestart));

        // 发布窗口之外的重启仍需人工确认异常退出原因。
        release.FinishedAtUtc = now.AddMinutes(-45);
        await context.SaveChangesAsync();
        var unexplained = await service.EvaluateAsync(new SystemAlertEvaluationContext(0, true, now.AddSeconds(-5)), CancellationToken.None);
        var restart = Assert.Single(unexplained, alert => alert.Type == SystemAlertService.TypeServiceRestart);
        Assert.Contains("未匹配到 15 分钟内的发布记录", restart.Message);
    }

    [Fact]
    public async Task QueryService_SupportsResolvedFilter_AndAcknowledgeKeepsResolvedStatus()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTime.UtcNow;
        context.SystemAlerts.AddRange(
            new SystemAlert { Type = SystemAlertService.TypeSlowCalls, Title = "慢调用", Message = "open", Status = SystemAlert.StatusOpen, CreatedAtUtc = now.AddMinutes(-3) },
            new SystemAlert { Type = SystemAlertService.TypeSlowCalls, Title = "慢调用", Message = "resolved", Status = SystemAlert.StatusResolved, CreatedAtUtc = now.AddMinutes(-40), LastOccurredAtUtc = now.AddMinutes(-30), ResolvedAtUtc = now.AddMinutes(-29), OccurrenceCount = 6 },
            new SystemAlert { Type = SystemAlertService.TypeServiceRestart, Title = "服务已重启", Message = "acked", Status = SystemAlert.StatusAcknowledged, CreatedAtUtc = now.AddMinutes(-20), AcknowledgedAtUtc = now.AddMinutes(-19), AcknowledgedBy = "admin" });
        await context.SaveChangesAsync();
        var service = new SystemAlertQueryService(context);

        var resolvedPage = await service.GetAsync("resolved", 1, 20, CancellationToken.None);
        var resolved = Assert.Single(resolvedPage.Items);
        Assert.Equal(SystemAlert.StatusResolved, resolved.Status);
        Assert.Equal(6, resolved.OccurrenceCount);
        Assert.NotNull(resolved.ResolvedAtUtc);
        Assert.Equal(1, resolvedPage.OpenCount);

        var acked = await service.AcknowledgeAsync(resolved.Id, "tester", CancellationToken.None);
        Assert.Equal(SystemAlert.StatusResolved, acked!.Status);
        Assert.Null(acked.AcknowledgedBy);
    }
}
