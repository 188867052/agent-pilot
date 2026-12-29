using System.Net;
using System.Text;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Tests;

/// <summary>AP-296 第一阶段：性能聚合、日志保留与正文拆表、日志丢弃计数、系统告警、WorkBuddy 异步作业。</summary>
public sealed class Ap296Phase1Tests
{
    // ---------- 日志保留 / 正文拆表 / 丢弃计数 ----------

    [Fact]
    public async Task PurgeExpiredAsync_DeletesOldLogsAndPayloadsOnly()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        var oldLog = Log(now.AddDays(-10), "tools/call", "add_comment", 50);
        var newLog = Log(now.AddMinutes(-5), "tools/call", "get_issue", 30);
        context.ApiLogs.AddRange(oldLog, newLog);
        await context.SaveChangesAsync();
        context.ApiLogPayloads.AddRange(
            new ApiLogPayload { ApiLogId = oldLog.Id, RequestBody = "old-req", ResponseBody = "old-res" },
            new ApiLogPayload { ApiLogId = newLog.Id, RequestBody = "new-req", ResponseBody = "new-res" });
        await context.SaveChangesAsync();

        var service = new ApiLogService(context);
        var result = await service.PurgeExpiredAsync(7, CancellationToken.None);

        Assert.Equal(1, result.Deleted);
        var remaining = await context.ApiLogs.AsNoTracking().Select(log => log.Id).ToListAsync();
        Assert.Equal(new[] { newLog.Id }, remaining);
        var payloads = await context.ApiLogPayloads.AsNoTracking().Select(item => item.ApiLogId).ToListAsync();
        Assert.Equal(new[] { newLog.Id }, payloads);

        var disabled = await service.PurgeExpiredAsync(0, CancellationToken.None);
        Assert.Equal(0, disabled.Deleted);
    }

    [Fact]
    public async Task ClearAsync_AlsoDeletesPayloadRows()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var old = Log(DateTimeOffset.UtcNow.AddDays(-2), "tools/call", "get_issue", 20);
        context.ApiLogs.Add(old);
        await context.SaveChangesAsync();
        context.ApiLogPayloads.Add(new ApiLogPayload { ApiLogId = old.Id, RequestBody = "req", ResponseBody = "res" });
        await context.SaveChangesAsync();

        var service = new ApiLogService(context);
        var result = await service.ClearAsync("24h", CancellationToken.None, "mcp");

        Assert.Equal(1, result.Deleted);
        Assert.Empty(await context.ApiLogPayloads.AsNoTracking().ToListAsync());
        Assert.Empty(await context.ApiLogs.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task GetPayloadAsync_ReadsSplitTableAndFallsBackToLegacyColumns()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var split = Log(DateTimeOffset.UtcNow.AddMinutes(-2), "tools/call", "add_comment", 10);
        var legacy = Log(DateTimeOffset.UtcNow.AddMinutes(-1), "tools/call", "get_issue", 10);
        legacy.RequestBody = "legacy-req";
        legacy.ResponseBody = "legacy-res";
        context.ApiLogs.AddRange(split, legacy);
        await context.SaveChangesAsync();
        context.ApiLogPayloads.Add(new ApiLogPayload { ApiLogId = split.Id, RequestBody = "split-req", ResponseBody = "split-res" });
        await context.SaveChangesAsync();

        var service = new ApiLogService(context);
        var splitPayload = await service.GetPayloadAsync(split.Id, CancellationToken.None);
        Assert.Equal("split-req", splitPayload!.RequestBody);
        Assert.Equal("split-res", splitPayload.ResponseBody);
        var legacyPayload = await service.GetPayloadAsync(legacy.Id, CancellationToken.None);
        Assert.Equal("legacy-req", legacyPayload!.RequestBody);
    }

    [Fact]
    public async Task ApiLogWriter_CountsDroppedSamplesWhenQueueIsFull()
    {
        var services = new ServiceCollection();
        services.AddSingleton<AppDbContext>(_ => null!);
        await using var provider = services.BuildServiceProvider();
        var writer = new ApiLogWriter(provider.GetRequiredService<IServiceScopeFactory>(), NullLogger<ApiLogWriter>.Instance);
        var accepted = 0;
        for (var i = 0; i < 2005; i++)
        {
            if (writer.TryEnqueue(Log(DateTimeOffset.UtcNow, null, null, 1))) accepted++;
        }
        Assert.Equal(2000, accepted);
        Assert.Equal(5, writer.DroppedCount);
    }

    // ---------- 系统告警 ----------

    [Fact]
    public async Task SystemAlertService_EvaluatesRulesCreatesAlertsAndRespectsCooldown()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        context.ApiLogs.AddRange(
            Log(now.AddMinutes(-3), null, null, 1500, failed: true),
            Log(now.AddMinutes(-2), null, null, 1200),
            Log(now.AddMinutes(-1), null, null, 30),
            Log(now.AddMinutes(-1), null, null, 40));
        await context.SaveChangesAsync();
        var options = Options.Create(new AgentPilotOptions
        {
            AlertWindowMinutes = 5,
            AlertSlowCallsThreshold = 2,
            AlertFailureRatePercent = 20,
            AlertFailureMinCalls = 4,
            AlertDroppedLogsThreshold = 1,
            AlertDbLogRatioPercent = 0,
            AlertCooldownMinutes = 30
        });
        var service = new SystemAlertService(context, options);

        var created = await service.EvaluateAsync(
            new SystemAlertEvaluationContext(3, true, DateTime.UtcNow.AddSeconds(-20)), CancellationToken.None);

        Assert.Equal(4, created.Count);
        Assert.Contains(created, alert => alert.Type == SystemAlertService.TypeSlowCalls);
        Assert.Contains(created, alert => alert.Type == SystemAlertService.TypeHighFailureRate);
        Assert.Contains(created, alert => alert.Type == SystemAlertService.TypeLogDropped);
        Assert.Contains(created, alert => alert.Type == SystemAlertService.TypeServiceRestart);
        Assert.Contains("1500", created.Single(alert => alert.Type == SystemAlertService.TypeSlowCalls).Message);

        var again = await service.EvaluateAsync(new SystemAlertEvaluationContext(0, false), CancellationToken.None);
        Assert.Empty(again);
        Assert.Equal(4, await context.SystemAlerts.AsNoTracking().CountAsync());
    }

    [Fact]
    public async Task SystemAlertQueryService_ListsAndAcknowledgesAlerts()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        context.SystemAlerts.AddRange(
            new SystemAlert { Type = "slow_calls", Title = "慢调用", Message = "m1", CreatedAtUtc = DateTime.UtcNow.AddMinutes(-2) },
            new SystemAlert { Type = "log_dropped", Title = "日志丢弃", Message = "m2", CreatedAtUtc = DateTime.UtcNow.AddMinutes(-1) });
        await context.SaveChangesAsync();
        var service = new SystemAlertQueryService(context);

        var open = await service.GetAsync("open", 1, 20, CancellationToken.None);
        Assert.Equal(2, open.Total);
        Assert.Equal(2, open.OpenCount);
        Assert.Equal("日志丢弃", open.Items[0].Title);

        var acked = await service.AcknowledgeAsync(open.Items[0].Id, "tester", CancellationToken.None);
        Assert.NotNull(acked);
        Assert.Equal(SystemAlert.StatusAcknowledged, acked!.Status);
        Assert.Equal("tester", acked.AcknowledgedBy);
        Assert.NotNull(acked.AcknowledgedAtUtc);
        Assert.Null(await service.AcknowledgeAsync(long.MaxValue, "tester", CancellationToken.None));

        var remaining = await service.AcknowledgeAllAsync("admin", CancellationToken.None);
        Assert.Equal(1, remaining);
        Assert.Equal(0, (await service.GetAsync("open", 1, 20, CancellationToken.None)).OpenCount);
    }

    // ---------- WorkBuddy 异步下发作业 ----------

    [Fact]
    public async Task WorkBuddySendJob_EnqueueThenProcessorSucceeds()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHttpHandler((request, _) => request.RequestUri!.AbsolutePath switch
        {
            "/api/tasks" => Json("""{"ok":true,"result":"本机执行完成"}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var workBuddy = CreateWorkBuddy(context, handler);
        await workBuddy.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest("", "", null, "http://frp.test:18990", "local-token"),
            "https://agentpilot.ink/api/workbuddy/callback",
            CancellationToken.None);

        var queue = new WorkBuddySendJobQueue();
        var jobs = new WorkBuddySendJobService(context, queue);
        var queued = await jobs.EnqueueAsync(new WorkBuddySendRequest("整理今日工单", "Work Buddy"), userId, "https://agentpilot.ink/api/workbuddy/callback", CancellationToken.None);
        Assert.Equal(WorkBuddySendJob.StatusPending, queued.Status);
        Assert.Equal("Work Buddy", queued.AgentName);

        var processor = new WorkBuddySendJobProcessor(
            context, workBuddy, Options.Create(new AgentPilotOptions()), NullLogger<WorkBuddySendJobProcessor>.Instance);
        await processor.ProcessAsync(queued.Id, CancellationToken.None);

        var stored = await jobs.GetAsync(queued.Id, CancellationToken.None);
        Assert.NotNull(stored);
        Assert.Equal(WorkBuddySendJob.StatusSucceeded, stored!.Status);
        Assert.Equal("frp", stored.Mode);
        Assert.Contains("本机执行完成", stored.Result);
        Assert.NotNull(stored.CommandId);
        Assert.NotNull(stored.StartedAtUtc);
        Assert.NotNull(stored.FinishedAtUtc);
        var command = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == stored.CommandId);
        Assert.Equal("done", command.Status);
    }

    [Fact]
    public async Task WorkBuddySendJob_TimeoutMarksJobFailed()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHttpHandler((request, _) =>
        {
            if (request.RequestUri!.AbsolutePath == "/api/tasks") Thread.Sleep(1500);
            return Json("""{"ok":true,"result":"slow"}""");
        });
        var workBuddy = CreateWorkBuddy(context, handler);
        await workBuddy.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest("", "", null, "http://frp.test:18990", "local-token"),
            "https://agentpilot.ink/api/workbuddy/callback",
            CancellationToken.None);
        var jobs = new WorkBuddySendJobService(context, new WorkBuddySendJobQueue());
        var queued = await jobs.EnqueueAsync(new WorkBuddySendRequest("慢任务", null), userId, "https://agentpilot.ink/api/workbuddy/callback", CancellationToken.None);
        var processor = new WorkBuddySendJobProcessor(
            context, workBuddy, Options.Create(new AgentPilotOptions { WorkBuddySendJobTimeoutSeconds = 1 }), NullLogger<WorkBuddySendJobProcessor>.Instance);

        await processor.ProcessAsync(queued.Id, CancellationToken.None);

        var stored = await jobs.GetAsync(queued.Id, CancellationToken.None);
        Assert.Equal(WorkBuddySendJob.StatusFailed, stored!.Status);
        Assert.Contains("超时", stored.Error);
    }

    [Fact]
    public async Task WorkBuddySendJob_EnqueueValidatesInput()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var jobs = new WorkBuddySendJobService(context, new WorkBuddySendJobQueue());
        await Assert.ThrowsAsync<DomainException>(() =>
            jobs.EnqueueAsync(new WorkBuddySendRequest("  ", null), 1, "http://x/cb", CancellationToken.None));
        await Assert.ThrowsAsync<DomainException>(() =>
            jobs.EnqueueAsync(new WorkBuddySendRequest(new string('a', 1001), null), 1, "http://x/cb", CancellationToken.None));
    }

    // ---------- helpers ----------

    private static ApiLog Log(
        DateTimeOffset at,
        string? mcpTool,
        string? mcpMethod,
        long durationMs,
        bool failed = false,
        int statusCode = 200)
        => new()
        {
            RequestedAtUtc = at,
            RequestedAtUnixMs = at.ToUnixTimeMilliseconds(),
            Method = "POST",
            Path = mcpTool is null ? "/api/projects" : "/api/mcp",
            RouteTemplate = mcpTool is null ? "api/projects" : "api/mcp",
            StatusCode = statusCode,
            DurationMs = durationMs,
            Succeeded = !failed,
            McpMethod = mcpTool is null ? null : "tools/call",
            McpTool = mcpTool,
            RequestBody = null,
            ResponseBody = null
        };

    private static WorkBuddyOpenPlatformService CreateWorkBuddy(AppDbContext context, HttpMessageHandler handler)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["WorkBuddy:BaseUrl"] = "https://wb.test" })
            .Build();
        var access = new ProjectAccessService(context);
        var mapper = TestDatabase.CreateMapper();
        return new WorkBuddyOpenPlatformService(
            context,
            new StubHttpClientFactory(handler),
            configuration,
            new IssueService(context, access, mapper),
            new CommentService(context, access, mapper));
    }

    private static HttpResponseMessage Json(string json)
        => new(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class StubHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class StubHttpHandler(Func<HttpRequestMessage, string?, HttpResponseMessage> responder) : HttpMessageHandler
    {
        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            return responder(request, body);
        }
    }
}
