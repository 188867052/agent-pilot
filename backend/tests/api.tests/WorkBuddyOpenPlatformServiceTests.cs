using System.Net;
using System.Text;
using System.Text.Json;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;

namespace AgentPilot.Api.Tests;

/// <summary>AP-261：WorkBuddy 开放平台对接（OAuth 授权、在线状态、本地助理任务下发与指令记录）。</summary>
public sealed class WorkBuddyOpenPlatformServiceTests
{
    private const string ApiBase = "https://wb.test";
    private const string RedirectUri = "https://agentpilot.ink/api/workbuddy/callback";

    [Fact]
    public async Task SendMessageAsync_RequiresConfigurationAndAuthorization()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler();
        var service = CreateService(context, handler);

        var notConfigured = await Assert.ThrowsAsync<DomainException>(
            () => service.SendMessageAsync(new WorkBuddySendRequest("整理今日工单", null), userId, RedirectUri, CancellationToken.None));
        Assert.Contains("尚未配置", notConfigured.Message);

        await service.SaveConfigAsync(new SaveWorkBuddyConfigRequest("app_123", "sk_secret", RedirectUri), RedirectUri, CancellationToken.None);
        var notAuthorized = await Assert.ThrowsAsync<DomainException>(
            () => service.SendMessageAsync(new WorkBuddySendRequest("整理今日工单", null), userId, RedirectUri, CancellationToken.None));
        Assert.Contains("尚未完成 WorkBuddy 授权", notAuthorized.Message);
        Assert.Empty(handler.Requests);
    }

    [Fact]
    public async Task SaveConfigAuthorizeCallback_StoresTokensAndQueriesOnline()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/openapi/v2/token" => Json("""
                {"access_token":"token-1","token_type":"Bearer","expires_in":3600,"refresh_token":"refresh-1","scope":"user.localassistant.invokable user.localassistant.readable","open_id":"op_1"}
                """),
            "/openapi/v2/localassistant" => Json("""{"code":0,"msg":"success","request_id":"req-online","data":{"online":true}}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var service = CreateService(context, handler);

        var saved = await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest(" app_123 ", " sk_secret ", RedirectUri), RedirectUri, CancellationToken.None);
        Assert.Equal("app_123", saved.ClientId);
        Assert.True(saved.HasClientSecret);
        Assert.False(saved.Authorized);
        Assert.Equal(ApiBase, saved.ApiBaseUrl);
        Assert.Equal(WorkBuddyOpenPlatformService.RequiredScope, saved.RequiredScope);

        var authorize = await service.CreateAuthorizeUrlAsync(RedirectUri, CancellationToken.None);
        Assert.StartsWith(ApiBase + "/openapi/v2/authorize?", authorize.AuthorizeUrl);
        Assert.Contains("response_type=code", authorize.AuthorizeUrl);
        Assert.Contains("client_id=app_123", authorize.AuthorizeUrl);
        Assert.Contains("state=" + authorize.State, authorize.AuthorizeUrl);
        Assert.Contains(Uri.EscapeDataString(WorkBuddyOpenPlatformService.RequiredScope), authorize.AuthorizeUrl);

        // state 不匹配时拒绝回调
        var invalid = await service.HandleCallbackAsync("auth-code", "wrong-state", null, null, CancellationToken.None);
        Assert.False(invalid.Success);
        Assert.Contains("state", invalid.Message);

        var callback = await service.HandleCallbackAsync("auth-code", authorize.State, null, null, CancellationToken.None);
        Assert.True(callback.Success, callback.Message);
        var tokenRequest = handler.Requests.Last(item => item.PathAndQuery == "/openapi/v2/token");
        Assert.Contains("grant_type=authorization_code", tokenRequest.Body);
        Assert.Contains("code=auth-code", tokenRequest.Body);
        Assert.Contains("client_secret=sk_secret", tokenRequest.Body);
        Assert.Contains("redirect_uri=" + Uri.EscapeDataString(RedirectUri), tokenRequest.Body);

        // state 一次性：重放失败
        var replay = await service.HandleCallbackAsync("auth-code", authorize.State, null, null, CancellationToken.None);
        Assert.False(replay.Success);

        var config = await service.GetConfigAsync(RedirectUri, CancellationToken.None);
        Assert.True(config.Authorized);
        Assert.True(config.Online);
        Assert.Equal("op_1", config.OpenId);
        Assert.NotNull(config.TokenExpiresAtUtc);
        Assert.Null(config.LastError);
        var onlineRequest = handler.Requests.Last(item => item.PathAndQuery == "/openapi/v2/localassistant");
        Assert.Equal("Bearer token-1", onlineRequest.Authorization);
    }

    [Fact]
    public async Task SendMessageAsync_PostsToLocalAssistantAndRecordsDoneCommand()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/openapi/v2/token" => Json("""{"access_token":"token-1","expires_in":3600,"refresh_token":"refresh-1","open_id":"op_1"}"""),
            "/openapi/v2/localassistant/message" => Json("""{"code":0,"msg":"success","request_id":"req-1","data":{"message_id":"msg-001"}}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var service = CreateService(context, handler);
        await AuthorizeAsync(service);

        var result = await service.SendMessageAsync(
            new WorkBuddySendRequest("整理今日处理的工单并汇报", null), userId, RedirectUri, CancellationToken.None);
        Assert.True(result.Success);
        Assert.Equal("msg-001", result.MessageId);
        Assert.Equal("req-1", result.RequestId);
        Assert.NotNull(result.CommandId);

        var messageRequest = handler.Requests.Last(item => item.PathAndQuery == "/openapi/v2/localassistant/message");
        Assert.Equal("POST", messageRequest.Method);
        Assert.Equal("Bearer token-1", messageRequest.Authorization);
        Assert.Contains("整理今日处理的工单并汇报", messageRequest.Body);
        Assert.Contains("\"msg_type\":\"text\"", messageRequest.Body);

        var command = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == result.CommandId);
        Assert.Equal(WorkBuddyOpenPlatformService.DefaultAgentName, command.AgentName);
        Assert.Equal("instruction", command.CommandType);
        Assert.Equal("done", command.Status);
        Assert.Contains("msg-001", command.Result);
        Assert.NotNull(command.CompletedAtUtc);
    }

    [Fact]
    public async Task SendMessageAsync_BusinessError_RecordsFailedCommandAndThrows()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/openapi/v2/token" => Json("""{"access_token":"token-1","expires_in":3600,"refresh_token":"refresh-1","open_id":"op_1"}"""),
            "/openapi/v2/localassistant/message" => new HttpResponseMessage(HttpStatusCode.Forbidden)
            {
                Content = new StringContent("""{"code":403,"error":"forbidden","msg":"LocalAssistant 身份缺失","request_id":"req-403"}""", Encoding.UTF8, "application/json")
            },
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var service = CreateService(context, handler);
        await AuthorizeAsync(service);

        var exception = await Assert.ThrowsAsync<DomainException>(
            () => service.SendMessageAsync(new WorkBuddySendRequest("汇报进度", null), userId, RedirectUri, CancellationToken.None));
        Assert.Contains("LocalAssistant 身份缺失", exception.Message);

        var command = await context.AgentCommands.AsNoTracking().OrderByDescending(item => item.Id).FirstAsync();
        Assert.Equal("failed", command.Status);
        Assert.Equal("汇报进度", command.Message);
        Assert.Contains("LocalAssistant 身份缺失", command.Result);
    }

    [Fact]
    public async Task SendMessageAsync_ExpiredToken_RefreshesAndRetriesWithNewToken()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var tokenCalls = 0;
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/openapi/v2/token" => Json(body!.Contains("grant_type=refresh_token")
                ? $$"""{"access_token":"token-{{++tokenCalls + 1}}","expires_in":3600,"refresh_token":"refresh-2","open_id":"op_1"}"""
                : """{"access_token":"token-1","expires_in":3600,"refresh_token":"refresh-1","open_id":"op_1"}"""),
            "/openapi/v2/localassistant/message" => Json("""{"code":0,"msg":"success","request_id":"req-2","data":{"message_id":"msg-002"}}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var service = CreateService(context, handler);
        await AuthorizeAsync(service);

        var row = await context.WorkBuddyIntegrations.SingleAsync();
        row.TokenExpiresAtUtc = DateTime.UtcNow.AddMinutes(-1);
        await context.SaveChangesAsync();

        var result = await service.SendMessageAsync(new WorkBuddySendRequest("刷新后再发", null), userId, RedirectUri, CancellationToken.None);
        Assert.True(result.Success);
        Assert.Equal("msg-002", result.MessageId);

        var refreshCall = handler.Requests.Last(item => item.PathAndQuery == "/openapi/v2/token");
        Assert.Contains("grant_type=refresh_token", refreshCall.Body);
        Assert.Contains("refresh_token=refresh-1", refreshCall.Body);
        var messageCall = handler.Requests.Last(item => item.PathAndQuery == "/openapi/v2/localassistant/message");
        Assert.Equal("Bearer token-2", messageCall.Authorization);
    }

    [Fact]
    public async Task SendMessageAsync_LocalApiViaFrp_DirectlyExecutesAndRecordsResult()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/health" => Json("""{"ok":true,"service":"local-task-api"}"""),
            "/api/tasks" => Json("""{"ok":true,"mode":"ai","result":"本机执行完成"}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var service = CreateService(context, handler);

        var saved = await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest("", "", null, "http://frp.test:18990/", "local-token"), RedirectUri, CancellationToken.None);
        Assert.Equal("http://frp.test:18990", saved.LocalApiBaseUrl);
        Assert.True(saved.HasLocalApiToken);
        Assert.True(saved.LocalApiOnline);

        var result = await service.SendMessageAsync(
            new WorkBuddySendRequest("汇报本机状态", null), userId, RedirectUri, CancellationToken.None);
        Assert.True(result.Success);
        Assert.Equal("frp", result.Mode);
        Assert.False(result.Queued);
        Assert.Contains("本机执行完成", result.Result);

        var taskRequest = handler.Requests.Last(item => item.PathAndQuery == "/api/tasks");
        Assert.Equal("Bearer local-token", taskRequest.Authorization);
        Assert.Contains("汇报本机状态", taskRequest.Body);
        var command = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == result.CommandId);
        Assert.Equal("done", command.Status);
        Assert.Contains("本机执行完成", command.Result);
        Assert.Empty(await context.LocalTasks.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task SendMessageAsync_FrpUnreachable_QueuesAndWorkerClaimsAndCompletes()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/api/tasks" => throw new HttpRequestException("connection refused"),
            _ => new HttpResponseMessage(HttpStatusCode.ServiceUnavailable),
        });
        var service = CreateService(context, handler);
        await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest("", "", null, "http://frp.test:18990", "local-token"), RedirectUri, CancellationToken.None);

        var result = await service.SendMessageAsync(
            new WorkBuddySendRequest("断网时排队的任务", null), userId, RedirectUri, CancellationToken.None);
        Assert.True(result.Success);
        Assert.Equal("queue", result.Mode);
        Assert.True(result.Queued);

        var queued = await context.LocalTasks.AsNoTracking().SingleAsync();
        Assert.Equal("Pending", queued.Status);
        Assert.Equal("断网时排队的任务", queued.Instruction);
        var pendingCommand = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == result.CommandId);
        Assert.Equal("pending", pendingCommand.Status);

        await Assert.ThrowsAsync<DomainException>(() => service.ClaimLocalTaskAsync("wrong-token", CancellationToken.None));
        var claimed = await service.ClaimLocalTaskAsync("local-token", CancellationToken.None);
        Assert.NotNull(claimed);
        Assert.Equal(queued.Id, claimed!.Id);
        Assert.Null(await service.ClaimLocalTaskAsync("local-token", CancellationToken.None));

        await service.CompleteLocalTaskAsync(
            queued.Id, new LocalTaskResultRequest(true, "worker 执行成功", null), "local-token", CancellationToken.None);
        var done = await context.LocalTasks.AsNoTracking().SingleAsync(item => item.Id == queued.Id);
        Assert.Equal("Done", done.Status);
        Assert.Equal("worker 执行成功", done.Result);
        var command = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == result.CommandId);
        Assert.Equal("done", command.Status);
        Assert.Contains("worker 执行成功", command.Result);
        Assert.NotNull(command.CompletedAtUtc);
    }

    [Fact]
    public async Task SendMessageAsync_MentionsIssue_EnrichesLocalPromptWithIssueContextAndActions()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issue = await context.Issues.AsNoTracking()
            .Include(item => item.Project)
            .Include(item => item.Column)
            .FirstAsync(item => item.Project!.Key == "OPS" && item.Number == 3);
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/health" => Json("""{"ok":true}"""),
            "/api/tasks" => Json("""{"ok":true,"result":"已把 OPS-3 改为进行中"}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var service = CreateService(context, handler);
        await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest(null, null, RedirectUri, "http://frp.test:18990", "local-token"),
            RedirectUri,
            CancellationToken.None);

        var content = "开始处理这个 https://agentpilot.test/issues/OPS-3，开始后把状态改为处理中";
        var result = await service.SendMessageAsync(new WorkBuddySendRequest(content, null), userId, RedirectUri, CancellationToken.None);
        Assert.True(result.Success);
        Assert.Equal("frp", result.Mode);

        var posted = handler.Requests.Last(item => item.PathAndQuery == "/api/tasks");
        using var document = JsonDocument.Parse(posted.Body!);
        var prompt = document.RootElement.GetProperty("instruction").GetString()!;
        Assert.StartsWith(content, prompt);
        Assert.Contains("工单 OPS-3：" + issue.Title, prompt);
        Assert.Contains("当前状态：" + issue.Column!.Name, prompt);
        Assert.Contains("【工单操作接口】", prompt);
        Assert.Contains("https://agentpilot.ink/api/workbuddy/local-actions", prompt);
        Assert.Contains("$AGENT_PILOT_TASK_TOKEN", prompt);
        Assert.Contains("\"userId\":" + userId, prompt);
        // 指令记录仍保存用户原始输入，不把自动附加的上下文写进 Agent 指令记录。
        var command = await context.AgentCommands.AsNoTracking().OrderByDescending(item => item.Id).FirstAsync();
        Assert.Equal(content, command.Message);
    }

    [Fact]
    public async Task LocalTaskActions_RequireIssueKeyAndWorkerToken()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = CreateService(context, new StubHandler());
        await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest(null, null, RedirectUri, "http://frp.test:18990", "local-token"),
            RedirectUri,
            CancellationToken.None);

        var invalid = await Assert.ThrowsAsync<DomainException>(() => service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("get_issue", "OPS-3", userId), "wrong-token", CancellationToken.None));
        Assert.Contains("凭据无效", invalid.Message);

        var missing = await Assert.ThrowsAsync<DomainException>(() => service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("move", "OPS-99999", userId, Status: "进行中"), "local-token", CancellationToken.None));
        Assert.Contains("不存在", missing.Message);
    }

    [Fact]
    public async Task LocalTaskActions_GetMoveAndCommentIssue()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = CreateService(context, new StubHandler());
        await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest(null, null, RedirectUri, "http://frp.test:18990", "local-token"),
            RedirectUri,
            CancellationToken.None);

        var fetched = await service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("get_issue", "OPS-3", userId), "local-token", CancellationToken.None);
        var snapshot = Assert.IsType<LocalTaskIssueSnapshotDto>(fetched.Issue);
        Assert.Equal("OPS-3", snapshot.Key);
        Assert.Equal("Todo", snapshot.StatusCategory);
        Assert.False(string.IsNullOrWhiteSpace(snapshot.Title));

        // 中文别名「进行中」映射到 InProgress 类别的看板列。
        var moved = await service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("move", "OPS-3", userId, Status: "进行中"), "local-token", CancellationToken.None);
        var movedSnapshot = Assert.IsType<LocalTaskIssueSnapshotDto>(moved.Issue);
        Assert.Equal("InProgress", movedSnapshot.StatusCategory);
        Assert.Contains("已移动到", moved.Message);

        // AP-283: 中文别名「待回复」映射到 WaitingReply 类别的看板列。
        var waiting = await service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("move", "OPS-3", userId, Status: "待回复"), "local-token", CancellationToken.None);
        Assert.Equal("WaitingReply", Assert.IsType<LocalTaskIssueSnapshotDto>(waiting.Issue).StatusCategory);

        var back = await service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("move", "OPS-3", userId, Status: "进行中"), "local-token", CancellationToken.None);
        Assert.Equal("InProgress", Assert.IsType<LocalTaskIssueSnapshotDto>(back.Issue).StatusCategory);
        Assert.Contains("已移动到", back.Message);

        var again = await service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("move", "OPS-3", userId, Status: "In Progress"), "local-token", CancellationToken.None);
        Assert.Contains("无需移动", again.Message);

        var commented = await service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("comment", "OPS-3", userId, Body: "本机 CLI 已开始处理"), "local-token", CancellationToken.None);
        var commentSnapshot = Assert.IsType<LocalTaskIssueSnapshotDto>(commented.Issue);
        Assert.Contains(commentSnapshot.Comments, item => item.Body == "本机 CLI 已开始处理");
        Assert.Contains("添加评论", commented.Message);

        var bad = await Assert.ThrowsAsync<DomainException>(() => service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("comment", "OPS-3", userId, Body: "  "), "local-token", CancellationToken.None));
        Assert.Contains("body", bad.Message);

        var unknown = await Assert.ThrowsAsync<DomainException>(() => service.ExecuteLocalTaskActionAsync(
            new LocalTaskActionRequest("archive", "OPS-3", userId), "local-token", CancellationToken.None));
        Assert.Contains("不支持的 action", unknown.Message);
    }

    [Fact]
    public async Task DispatchInstructionCommand_WorkBuddyAgent_RunsOnLocalCliAndCompletesCommand()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler((request, body) => request.RequestUri!.AbsolutePath switch
        {
            "/api/tasks" => Json("""{"ok":true,"result":"本机执行完成"}"""),
            _ => new HttpResponseMessage(HttpStatusCode.NotFound),
        });
        var service = CreateService(context, handler);
        await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest("", "", null, "http://frp.test:18990", "local-token"), RedirectUri, CancellationToken.None);
        if (!await context.Agents.AnyAsync(item => item.Name == "Work Buddy"))
        {
            context.Agents.Add(new Agent
            {
                Name = "Work Buddy",
                AgentType = "WorkBuddy",
                Status = "idle",
                LastHeartbeatAtUtc = DateTime.UtcNow,
                CreatedAtUtc = DateTime.UtcNow,
                UpdatedAtUtc = DateTime.UtcNow,
            });
        }
        var command = new AgentCommand
        {
            AgentName = "Work Buddy",
            CommandType = "instruction",
            Message = "整理今日工单",
            Status = "pending",
            CreatedByUserId = userId,
            CreatedAtUtc = DateTime.UtcNow,
        };
        context.AgentCommands.Add(command);
        await context.SaveChangesAsync();

        var dispatched = await service.DispatchInstructionCommandAsync(command.Id, CancellationToken.None);
        Assert.True(dispatched);

        var taskRequest = handler.Requests.Last(item => item.PathAndQuery == "/api/tasks");
        Assert.Equal("Bearer local-token", taskRequest.Authorization);
        Assert.Contains("整理今日工单", taskRequest.Body);
        var saved = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == command.Id);
        Assert.Equal("done", saved.Status);
        Assert.Contains("frp 直连执行成功", saved.Result);
        Assert.Contains("本机执行完成", saved.Result);
        Assert.NotNull(saved.ConsumedAtUtc);
        Assert.NotNull(saved.CompletedAtUtc);
        Assert.Empty(await context.LocalTasks.AsNoTracking().ToListAsync());
    }

    [Fact]
    public async Task DispatchInstructionCommand_FrpUnreachable_QueuesForWorker()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler((request, body) => throw new HttpRequestException("connection refused"));
        var service = CreateService(context, handler);
        await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest("", "", null, "http://frp.test:18990", "local-token"), RedirectUri, CancellationToken.None);
        if (!await context.Agents.AnyAsync(item => item.Name == "Work Buddy"))
        {
            context.Agents.Add(new Agent
            {
                Name = "Work Buddy",
                AgentType = "WorkBuddy",
                Status = "idle",
                LastHeartbeatAtUtc = DateTime.UtcNow,
                CreatedAtUtc = DateTime.UtcNow,
                UpdatedAtUtc = DateTime.UtcNow,
            });
        }
        var command = new AgentCommand
        {
            AgentName = "Work Buddy",
            CommandType = "instruction",
            Message = "断网时的指令",
            Status = "pending",
            CreatedByUserId = userId,
            CreatedAtUtc = DateTime.UtcNow,
        };
        context.AgentCommands.Add(command);
        await context.SaveChangesAsync();

        var dispatched = await service.DispatchInstructionCommandAsync(command.Id, CancellationToken.None);
        Assert.True(dispatched);

        var saved = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == command.Id);
        Assert.Equal("pending", saved.Status);
        Assert.Null(saved.ConsumedAtUtc);
        Assert.Contains("已进入数据库队列", saved.Result);
        var queued = await context.LocalTasks.AsNoTracking().SingleAsync();
        Assert.Equal("断网时的指令", queued.Instruction);
        Assert.Equal(command.Id, queued.AgentCommandId);
        Assert.Equal("Pending", queued.Status);
    }

    [Fact]
    public async Task DispatchInstructionCommand_NonWorkBuddyAgent_StaysPending()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var userId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var handler = new StubHandler();
        var service = CreateService(context, handler);
        await service.SaveConfigAsync(
            new SaveWorkBuddyConfigRequest("", "", null, "http://frp.test:18990", "local-token"), RedirectUri, CancellationToken.None);
        context.Agents.Add(new Agent
        {
            Name = "Other Agent",
            AgentType = "General",
            Status = "idle",
            LastHeartbeatAtUtc = DateTime.UtcNow,
            CreatedAtUtc = DateTime.UtcNow,
            UpdatedAtUtc = DateTime.UtcNow,
        });
        var command = new AgentCommand
        {
            AgentName = "Other Agent",
            CommandType = "instruction",
            Message = "别的 Agent 的指令",
            Status = "pending",
            CreatedByUserId = userId,
            CreatedAtUtc = DateTime.UtcNow,
        };
        context.AgentCommands.Add(command);
        await context.SaveChangesAsync();

        var dispatched = await service.DispatchInstructionCommandAsync(command.Id, CancellationToken.None);
        Assert.False(dispatched);
        Assert.DoesNotContain(handler.Requests, item => item.PathAndQuery == "/api/tasks");
        var saved = await context.AgentCommands.AsNoTracking().SingleAsync(item => item.Id == command.Id);
        Assert.Equal("pending", saved.Status);
    }

    private static WorkBuddyOpenPlatformService CreateService(AppDbContext context, StubHandler handler)
    {
        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?> { ["WorkBuddy:BaseUrl"] = ApiBase })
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

    private static async Task AuthorizeAsync(WorkBuddyOpenPlatformService service)
    {
        await service.SaveConfigAsync(new SaveWorkBuddyConfigRequest("app_123", "sk_secret", RedirectUri), RedirectUri, CancellationToken.None);
        var authorize = await service.CreateAuthorizeUrlAsync(RedirectUri, CancellationToken.None);
        var callback = await service.HandleCallbackAsync("auth-code", authorize.State, null, null, CancellationToken.None);
        Assert.True(callback.Success, callback.Message);
    }

    private static HttpResponseMessage Json(string json)
        => new(HttpStatusCode.OK) { Content = new StringContent(json, Encoding.UTF8, "application/json") };

    private sealed class StubHttpClientFactory(HttpMessageHandler handler) : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new(handler, disposeHandler: false);
    }

    private sealed class StubHandler(Func<HttpRequestMessage, string?, HttpResponseMessage>? responder = null) : HttpMessageHandler
    {
        public List<(string Method, string PathAndQuery, string? Authorization, string? Body)> Requests { get; } = [];

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            var body = request.Content is null ? null : await request.Content.ReadAsStringAsync(cancellationToken);
            Requests.Add((request.Method.Method, request.RequestUri!.PathAndQuery, request.Headers.Authorization?.ToString(), body));
            return responder is null
                ? new HttpResponseMessage(HttpStatusCode.NotFound)
                : responder(request, body);
        }
    }
}
