using System.Security.Claims;
using System.Text.Json;
using System.Text.Json.Nodes;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Data;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-362：架构评审 P2 遗留修复——MCP 异常日志与 list_related/add_related/remove_related、
/// 评论置顶审计日志、ReleaseLogs 项目管理员角色校验、性能面板缓存键归一化。
/// </summary>
public sealed class Ap362ArchitectureReviewTests
{
    private sealed class CapturingLogger<T> : ILogger<T>
    {
        public List<(LogLevel Level, string Message, Exception? Exception)> Entries { get; } = [];

        public IDisposable? BeginScope<TState>(TState state) where TState : notnull => null;

        public bool IsEnabled(LogLevel logLevel) => true;

        public void Log<TState>(LogLevel logLevel, EventId eventId, TState state, Exception? exception, Func<TState, Exception?, string> formatter)
            => Entries.Add((logLevel, formatter(state, exception), exception));
    }

    private static McpService CreateMcp(TestDatabase database, out AppDbContext context, ILogger<McpService> logger)
    {
        context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var mapper = TestDatabase.CreateMapper();
        var sprints = new SprintService(context, access);
        return new McpService(
            context,
            new ProjectService(context, access, mapper),
            access,
            new IssueService(context, access, mapper),
            new CommentService(context, access, mapper),
            new BoardService(context, access, sprints, mapper),
            new DashboardService(context, access),
            sprints,
            logger: logger);
    }

    private static JsonElement Parse(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private static JsonElement ToolRequest(string tool, object? arguments = null)
        => Parse(JsonSerializer.Serialize(new
        {
            jsonrpc = "2.0",
            id = 1,
            method = "tools/call",
            @params = new { name = tool, arguments = arguments ?? new { } }
        }));

    private static JsonObject ToolPayload(JsonObject response)
        => response["result"]?.AsObject() ?? throw new InvalidOperationException("响应缺少 result。");

    private static bool IsError(JsonObject response)
        => ToolPayload(response)["isError"]?.GetValue<bool>() == true;

    private static JsonNode? Structured(JsonObject response)
        => ToolPayload(response)["structuredContent"];

    private static string ToolText(JsonObject response)
        => ToolPayload(response)["content"]![0]!["text"]!.GetValue<string>();

    [Fact]
    public async Task AP362_ListRelatedAndAddRelated_WorkThroughMcp_WithLinkTypeNormalization()
    {
        await using var database = await TestDatabase.CreateAsync();
        var logger = new CapturingLogger<McpService>();
        var mcp = CreateMcp(database, out var context, logger);
        await using var _ = context;
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var opsId = await TestSeed.IssueIdAsync(context, "OPS", 1);

        // add_related：中文「依赖」归一为 Dependency，出向（本工单依赖对方）。
        var added = await mcp.HandleAsync(ToolRequest("add_related", new
        {
            issueKey = "DEMO-1",
            relatedIssueKey = "OPS-1",
            linkType = "依赖"
        }), adminId, CancellationToken.None);
        Assert.False(IsError(added!));
        Assert.Equal("OPS-1", Structured(added!)!["key"]!.GetValue<string>());
        Assert.Equal("Dependency", Structured(added!)!["linkType"]!.GetValue<string>());
        Assert.Equal("Outgoing", Structured(added!)!["linkDirection"]!.GetValue<string>());

        // list_related：DEMO-1 为 Outgoing，OPS-1 为 Incoming。
        var demoList = await mcp.HandleAsync(ToolRequest("list_related", new { issueKey = "DEMO-1" }), adminId, CancellationToken.None);
        Assert.False(IsError(demoList!));
        Assert.Equal(1, Structured(demoList!)!["total"]!.GetValue<int>());
        Assert.Equal("Outgoing", Structured(demoList!)!["items"]![0]!["linkDirection"]!.GetValue<string>());

        var opsList = await mcp.HandleAsync(ToolRequest("list_related", new { issueId = opsId }), adminId, CancellationToken.None);
        Assert.Equal(1, Structured(opsList!)!["total"]!.GetValue<int>());
        Assert.Equal("Incoming", Structured(opsList!)!["items"]![0]!["linkDirection"]!.GetValue<string>());

        // 相互依赖被拒绝（DomainException 转成 MCP isError，不记错误级日志）。
        var reverse = await mcp.HandleAsync(ToolRequest("add_related", new
        {
            issueKey = "OPS-1",
            relatedIssueKey = "DEMO-1",
            linkType = "Dependency"
        }), adminId, CancellationToken.None);
        Assert.True(IsError(reverse!));
        Assert.Contains("相互依赖", ToolText(reverse!));

        // remove_related 删除关联（关系不存在时幂等成功）。
        var removed = await mcp.HandleAsync(ToolRequest("remove_related", new { issueKey = "DEMO-1", relatedIssueKey = "OPS-1" }), adminId, CancellationToken.None);
        Assert.False(IsError(removed!));
        var afterRemove = await mcp.HandleAsync(ToolRequest("list_related", new { issueKey = "DEMO-1" }), adminId, CancellationToken.None);
        Assert.Equal(0, Structured(afterRemove!)!["total"]!.GetValue<int>());
        Assert.Equal(0, await context.IssueLinks.CountAsync());

        // 业务错误（DomainException）不产生错误级日志。
        Assert.DoesNotContain(logger.Entries, entry => entry.Level == LogLevel.Error);
    }

    [Fact]
    public async Task AP362_Mcp_ToolsList_AdvertisesRelatedTools()
    {
        await using var database = await TestDatabase.CreateAsync();
        var mcp = CreateMcp(database, out var context, new CapturingLogger<McpService>());
        await using var _ = context;
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);

        var response = await mcp.HandleAsync(Parse("""{"jsonrpc":"2.0","id":1,"method":"tools/list"}"""), adminId, CancellationToken.None);
        var names = response!["result"]!["tools"]!.AsArray().Select(tool => tool!["name"]!.GetValue<string>()).ToList();
        Assert.Contains("list_related", names);
        Assert.Contains("add_related", names);
        Assert.Contains("remove_related", names);
    }

    [Fact]
    public async Task AP362_Mcp_UnexpectedToolException_IsLoggedAndDoesNotLeakDetails()
    {
        await using var database = await TestDatabase.CreateAsync();
        var logger = new CapturingLogger<McpService>();
        var mcp = CreateMcp(database, out var context, logger);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        // 释放上下文后调用工具：查询直接抛 ObjectDisposedException，命中兜底 catch。
        await context.DisposeAsync();

        var response = await mcp.HandleAsync(ToolRequest("list_agents", new { }), adminId, CancellationToken.None);

        Assert.True(IsError(response!));
        Assert.Contains("工具执行失败", ToolText(response!));
        Assert.DoesNotContain(nameof(ObjectDisposedException), ToolText(response!));
        var entry = Assert.Single(logger.Entries, item => item.Level == LogLevel.Error);
        Assert.Contains("list_agents", entry.Message);
        Assert.NotNull(entry.Exception);
    }

    [Fact]
    public async Task AP362_SetPinned_WritesAuditLog_AndRejectsNonAdmin()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.LeoEmail);
        var access = new ProjectAccessService(context);
        var logger = new CapturingLogger<CommentService>();
        var comments = new CommentService(context, access, TestDatabase.CreateMapper(), logger: logger);
        var demoId = await TestSeed.IssueIdAsync(context, "DEMO", 1);
        var comment = await comments.AddAsync(demoId, adminId, new AddCommentRequest("AP-362 置顶审计测试"), CancellationToken.None);

        var forbidden = await Assert.ThrowsAsync<DomainException>(() =>
            comments.SetPinnedAsync(comment.Id, memberId, true, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, forbidden.StatusCode);
        Assert.DoesNotContain(logger.Entries, item => item.Message.Contains("CommentPinned"));

        var pinned = await comments.SetPinnedAsync(comment.Id, adminId, true, CancellationToken.None);
        Assert.True(pinned.IsPinned);
        var audit = Assert.Single(logger.Entries, item => item.Message.Contains("CommentPinned"));
        Assert.Contains($"comment={comment.Id}", audit.Message);
        Assert.Contains($"pinned=True", audit.Message);
    }

    private static ReleaseLogsController CreateReleaseLogsController(
        ReleaseLogService logs,
        ProjectAccessService access,
        int userId,
        ILogger<ReleaseLogsController>? logger = null)
    {
        var controller = new ReleaseLogsController(logs, access, null!, logger)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity([new Claim(ClaimTypes.NameIdentifier, userId.ToString())], "test"))
                }
            }
        };
        return controller;
    }

    [Fact]
    public async Task AP362_ReleaseLogs_RequireProjectAdmin_ForCreateAndUpdateTicket()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.LeoEmail);
        var access = new ProjectAccessService(context);
        var logs = new ReleaseLogService(context);
        var projectName = await context.Projects.Where(p => p.Key == "DEMO").Select(p => p.Name).SingleAsync();
        var day = new DateTime(2026, 12, 31, 1, 0, 0, DateTimeKind.Utc);
        var request = new CreateReleaseLogRequest(projectName, "20261231T010000Z", 1024, day, day.AddMinutes(1));

        // 普通成员（Leo 在 DEMO 是 Member）被 403 拒绝。
        var memberController = CreateReleaseLogsController(logs, access, memberId);
        var denied = await Assert.ThrowsAsync<DomainException>(() => memberController.Create(request, CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, denied.StatusCode);
        Assert.Equal(0, await context.ReleaseLogs.CountAsync());

        // 管理员（admin 在 DEMO 是 Admin）可登记。
        var adminController = CreateReleaseLogsController(logs, access, adminId);
        var created = await adminController.Create(request, CancellationToken.None);
        var dto = Assert.IsType<ReleaseLogDto>(Assert.IsType<OkObjectResult>(created.Result).Value);
        Assert.Equal(projectName, dto.ProjectName);

        // 回填工单编号同样要求管理员。
        var memberDenied = await Assert.ThrowsAsync<DomainException>(() =>
            memberController.UpdateTicket((int)dto.Id, new UpdateReleaseLogTicketRequest("AP-362"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, memberDenied.StatusCode);

        var updated = await adminController.UpdateTicket((int)dto.Id, new UpdateReleaseLogTicketRequest(" ap-362 "), CancellationToken.None);
        var updatedDto = Assert.IsType<ReleaseLogDto>(Assert.IsType<OkObjectResult>(updated.Result).Value);
        Assert.Equal("AP-362", updatedDto.ReleaseTicketKey);

        // 未知项目 404。
        var unknown = await Assert.ThrowsAsync<DomainException>(() =>
            adminController.Create(request with { ProjectName = "不存在的项目" }, CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, unknown.StatusCode);
    }

    [Fact]
    public void AP362_PerformanceController_CacheKey_IsNormalized()
    {
        Assert.Equal(
            ApiPerformanceController.BuildCacheKey("24h", "Login", "p95", "desc", 1, 10),
            ApiPerformanceController.BuildCacheKey(" 24H ", " Login ", " P95 ", " DESC", 1, 10));
        Assert.NotEqual(
            ApiPerformanceController.BuildCacheKey(null, "login", null, null, 1, 10),
            ApiPerformanceController.BuildCacheKey(null, "logout", null, null, 1, 10));
    }
}
