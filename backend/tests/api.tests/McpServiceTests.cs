using System.Text.Json;
using System.Text.Json.Nodes;
using AgentPilot.Api.Data;
using AgentPilot.Api.Services;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-158: MCP 服务端协议处理与工具调用（使用真实 MSSQL 迁移种子库）。</summary>
public sealed class McpServiceTests
{
    private static async Task<(McpService Mcp, AppDbContext Context, int AdminId)> CreateAsync(TestDatabase database)
    {
        var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var mapper = TestDatabase.CreateMapper();
        var sprints = new SprintService(context, access);
        var mcp = new McpService(
            context,
            new ProjectService(context, access, mapper),
            access,
            new IssueService(context, access, mapper),
            new CommentService(context, access, mapper),
            new BoardService(context, access, sprints, mapper),
            new DashboardService(context, access),
            sprints);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        return (mcp, context, adminId);
    }

    private static JsonElement Parse(string json) => JsonDocument.Parse(json).RootElement.Clone();

    private static JsonElement ToolRequest(string tool, object? arguments = null)
    {
        var json = JsonSerializer.Serialize(new
        {
            jsonrpc = "2.0",
            id = 1,
            method = "tools/call",
            @params = new { name = tool, arguments = arguments ?? new { } }
        });
        return Parse(json);
    }

    private static JsonObject ToolPayload(JsonObject response)
    {
        var result = response["result"]?.AsObject()
            ?? throw new InvalidOperationException("响应缺少 result。");
        return result;
    }

    private static string ToolText(JsonObject response)
        => ToolPayload(response)["content"]![0]!["text"]!.GetValue<string>();

    private static JsonNode? Structured(JsonObject response)
        => ToolPayload(response)["structuredContent"];

    [Fact]
    public async Task Initialize_EchoesSupportedProtocolVersion_AndAdvertisesTools()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(Parse(
            """{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"test","version":"1.0"}}}"""),
            adminId, CancellationToken.None);

        Assert.NotNull(response);
        Assert.Equal("2.0", response!["jsonrpc"]!.GetValue<string>());
        Assert.Equal(1, response["id"]!.GetValue<int>());
        var result = response["result"]!;
        Assert.Equal("2025-03-26", result["protocolVersion"]!.GetValue<string>());
        Assert.Equal("agent-pilot", result["serverInfo"]!["name"]!.GetValue<string>());
        Assert.NotNull(result["capabilities"]!["tools"]);
        Assert.Null(result["capabilities"]!["resources"]);
        Assert.Null(result["capabilities"]!["prompts"]);
        Assert.False(string.IsNullOrWhiteSpace(result["instructions"]!.GetValue<string>()));
    }

    [Theory]
    [InlineData("resources/list")]
    [InlineData("resources/templates/list")]
    [InlineData("prompts/list")]
    [InlineData("resources/read")]
    [InlineData("prompts/get")]
    public async Task AP185_UnimplementedCapabilities_ReturnMethodNotFound(string method)
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(
            Parse(JsonSerializer.Serialize(new { jsonrpc = "2.0", id = 1, method, @params = new { } })),
            adminId, CancellationToken.None);

        Assert.Equal(-32601, response!["error"]!["code"]!.GetValue<int>());
        Assert.Contains(method, response["error"]!["message"]!.GetValue<string>());
        Assert.Null(response["result"]);
    }

    [Fact]
    public async Task Initialize_UnknownProtocolVersion_FallsBackToLatest()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(Parse(
            """{"jsonrpc":"2.0","id":2,"method":"initialize","params":{"protocolVersion":"1999-01-01"}}"""),
            adminId, CancellationToken.None);

        Assert.Equal(McpService.LatestProtocolVersion, response!["result"]!["protocolVersion"]!.GetValue<string>());
    }

    [Fact]
    public async Task ToolsList_ContainsAllAgentPilotTools()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(
            Parse("""{"jsonrpc":"2.0","id":"list","method":"tools/list","params":{}}"""),
            adminId, CancellationToken.None);

        var tools = response!["result"]!["tools"]!.AsArray();
        var names = tools.Select(tool => tool!["name"]!.GetValue<string>()).ToList();
        foreach (var expected in new[]
                 {
                     "whoami", "list_projects", "get_project", "get_board", "list_issues", "get_issue",
                     "create_issue", "update_issue", "move_issue", "add_comment", "list_comments",
                     "list_sprints", "get_dashboard", "list_issue_history",
                     "report_agent_activity", "list_agent_activities",
                     "register_agent", "heartbeat", "report_agent_status",
                     "check_agent_heartbeat",
                     "list_agents", "list_agent_commands", "ack_agent_command"
                 })
            Assert.Contains(expected, names);

        var getIssue = tools.Single(tool => tool!["name"]!.GetValue<string>() == "get_issue")!;
        Assert.Equal("object", getIssue["inputSchema"]!["type"]!.GetValue<string>());
        Assert.True(getIssue["inputSchema"]!["properties"]!.AsObject().ContainsKey("issueKey"));
    }

    [Fact]
    public async Task Notification_WithoutId_ReturnsNoResponse()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(
            Parse("""{"jsonrpc":"2.0","method":"notifications/initialized"}"""),
            adminId, CancellationToken.None);

        Assert.Null(response);
    }

    [Fact]
    public async Task UnknownMethod_ReturnsMethodNotFoundError()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(
            Parse("""{"jsonrpc":"2.0","id":7,"method":"does/not/exist"}"""),
            adminId, CancellationToken.None);

        Assert.Equal(7, response!["id"]!.GetValue<int>());
        Assert.Equal(-32601, response["error"]!["code"]!.GetValue<int>());
    }

    [Fact]
    public async Task InvalidRequest_MissingJsonRpc_ReturnsInvalidRequestError()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(
            Parse("""{"id":1,"method":"ping"}"""),
            adminId, CancellationToken.None);

        Assert.Equal(-32600, response!["error"]!["code"]!.GetValue<int>());
    }

    [Fact]
    public async Task ListProjects_ReturnsProjectsVisibleToCurrentUser()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(ToolRequest("list_projects"), adminId, CancellationToken.None);

        Assert.NotNull(response);
        Assert.False(ToolPayload(response!).IsError());
        var projects = Structured(response!)!.AsArray();
        Assert.Contains(projects, project => project!["key"]!.GetValue<string>() == "DEMO");
        Assert.Contains("DEMO", ToolText(response!));
    }

    [Fact]
    public async Task CreateUpdateMoveComment_RoundTripThroughTools()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        // 1) create_issue
        var created = await mcp.HandleAsync(ToolRequest("create_issue", new
        {
            projectKey = "DEMO",
            title = "MCP 创建测试",
            description = "<p>通过 MCP 创建</p>",
            type = "Bug",
            priority = "High",
            autoExecute = false
        }), adminId, CancellationToken.None);
        Assert.NotNull(created);
        Assert.False(ToolPayload(created!).IsError());
        var createdNode = Structured(created!)!;
        var issueKey = createdNode["key"]!.GetValue<string>();
        Assert.StartsWith("DEMO-", issueKey);
        Assert.Equal("MCP 创建测试", createdNode["title"]!.GetValue<string>());
        Assert.False(createdNode["autoExecute"]!.GetValue<bool>());

        // 2) get_issue by key
        var fetched = await mcp.HandleAsync(
            ToolRequest("get_issue", new { issueKey }), adminId, CancellationToken.None);
        Assert.Equal(issueKey, Structured(fetched!)!["key"]!.GetValue<string>());

        // 3) add_comment + list_comments
        var commented = await mcp.HandleAsync(
            ToolRequest("add_comment", new { issueKey, body = "MCP 评论测试" }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(commented!).IsError());
        Assert.Equal("MCP 评论测试", Structured(commented!)!["body"]!.GetValue<string>());

        var listedComments = await mcp.HandleAsync(
            ToolRequest("list_comments", new { issueKey }), adminId, CancellationToken.None);
        Assert.Contains("MCP 评论测试", ToolText(listedComments!));

        // 4) update_issue：只改显式传入的字段，其余保持原值
        var updated = await mcp.HandleAsync(ToolRequest("update_issue", new
        {
            issueKey,
            title = "MCP 更新标题",
            priority = "Lowest"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(updated!).IsError());
        var updatedNode = Structured(updated!)!;
        Assert.Equal("MCP 更新标题", updatedNode["title"]!.GetValue<string>());
        Assert.Equal("Lowest", updatedNode["priority"]!.GetValue<string>());
        Assert.Equal("Bug", updatedNode["type"]!.GetValue<string>());
        Assert.False(updatedNode["autoExecute"]!.GetValue<bool>());
        Assert.NotNull(updatedNode["description"]);

        // 5) move_issue by columnName（AP-268：改名后旧列名 Pending Review 仍按别名解析到待验收列）
        var moved = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "Pending Review"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(moved!).IsError());
        Assert.Equal("PendingReview", Structured(moved!)!["columnCategory"]!.GetValue<string>());

        // 6) list_issue_history 能看到字段变更
        var history = await mcp.HandleAsync(ToolRequest("list_issue_history", new
        {
            issueKey,
            pageSize = 10
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(history!).IsError());
        Assert.True(Structured(history!)!["total"]!.GetValue<int>() >= 1);
    }

    [Fact]
    public async Task AP283_MoveIssue_WaitingReply_AliasResolvesToWaitingReplyColumn()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var created = await mcp.HandleAsync(ToolRequest("create_issue", new
        {
            projectKey = "DEMO",
            title = "AP-283 待回复状态移动测试"
        }), adminId, CancellationToken.None);
        var issueKey = Structured(created!)!["key"]!.GetValue<string>();

        // 中文别名「待回复」解析到 WaitingReply 类别列
        var moved = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "待回复"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(moved!).IsError());
        Assert.Equal("WaitingReply", Structured(moved!)!["columnCategory"]!.GetValue<string>());

        // 英文列名 Waiting Reply 精确匹配同一条列
        var movedBack = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "In Progress"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(movedBack!).IsError());
        var movedAgain = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "Waiting Reply"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(movedAgain!).IsError());
        Assert.Equal("WaitingReply", Structured(movedAgain!)!["columnCategory"]!.GetValue<string>());
    }

    [Fact]
    public async Task AP363_MoveIssue_Testing_AliasResolvesToTestingColumn()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var created = await mcp.HandleAsync(ToolRequest("create_issue", new
        {
            projectKey = "DEMO",
            title = "AP-363 待测试状态移动测试"
        }), adminId, CancellationToken.None);
        var issueKey = Structured(created!)!["key"]!.GetValue<string>();

        // 中文别名「待测试」解析到 Testing 类别列（正式环境测试）
        var moved = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "待测试"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(moved!).IsError());
        Assert.Equal("Testing", Structured(moved!)!["columnCategory"]!.GetValue<string>());

        // 英文列名 Testing 精确匹配同一条列
        var movedBack = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "Pending Release"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(movedBack!).IsError());
        var movedAgain = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "Testing"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(movedAgain!).IsError());
        Assert.Equal("Testing", Structured(movedAgain!)!["columnCategory"]!.GetValue<string>());
    }

    [Fact]
    public async Task MoveIssue_ExpectedFromColumn_CasSucceedsOnceThenReturnsConflict()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var created = await mcp.HandleAsync(ToolRequest("create_issue", new
        {
            projectKey = "DEMO",
            title = "AP-213 条件移动测试",
            description = "<p>CAS move</p>"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(created!).IsError());
        var createdNode = Structured(created!)!;
        var issueKey = createdNode["key"]!.GetValue<string>();
        var sourceColumnId = createdNode["column"]!["id"]!.GetValue<int>();
        var sourceColumnName = createdNode["column"]!["name"]!.GetValue<string>();

        // 1) 通过列名 expectedFrom 条件移动到 In Progress：成功
        var moved = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "In Progress",
            expectedFrom = sourceColumnName
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(moved!).IsError());
        Assert.Equal("InProgress", Structured(moved!)!["columnCategory"]!.GetValue<string>());

        // 2) 另一个 Agent 仍携带旧的期望列 id 来抢：返回冲突错误，工单保持在 In Progress
        var conflict = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey,
            columnName = "Pending Verification",
            expectedFromColumnId = sourceColumnId
        }), adminId, CancellationToken.None);
        Assert.True(ToolPayload(conflict!).IsError());
        Assert.Contains("已被他人领取或移动", ToolText(conflict!));

        var fetched = await mcp.HandleAsync(ToolRequest("get_issue", new { issueKey }), adminId, CancellationToken.None);
        Assert.Equal("InProgress", Structured(fetched!)!["column"]!["category"]!.GetValue<string>());
    }

    [Fact]
    public async Task ListIssues_SupportsFiltersAndPagination()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(ToolRequest("list_issues", new
        {
            projectKey = "DEMO",
            page = 1,
            pageSize = 3,
            sort = "updated"
        }), adminId, CancellationToken.None);

        Assert.False(ToolPayload(response!).IsError());
        var node = Structured(response!)!;
        Assert.Equal(1, node["page"]!.GetValue<int>());
        Assert.Equal(3, node["pageSize"]!.GetValue<int>());
        Assert.True(node["total"]!.GetValue<int>() >= 1);
        Assert.True(node["items"]!.AsArray().Count <= 3);
    }

    [Fact]
    public async Task ToolCall_MissingRequiredArgument_ReturnsToolErrorInsteadOfProtocolError()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(ToolRequest("get_issue"), adminId, CancellationToken.None);

        Assert.Null(response!["error"]);
        Assert.True(ToolPayload(response!).IsError());
        Assert.Contains("issueKey", ToolText(response!));
    }

    [Fact]
    public async Task ToolCall_BusinessError_ReturnsToolError()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(
            ToolRequest("get_project", new { projectKey = "NO_SUCH_PROJECT" }), adminId, CancellationToken.None);

        Assert.NotNull(response);
        Assert.True(ToolPayload(response!).IsError());
        Assert.Contains("项目不存在", ToolText(response!));
    }

    [Fact]
    public async Task ToolCall_UnknownTool_ReturnsToolError()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var response = await mcp.HandleAsync(ToolRequest("no_such_tool"), adminId, CancellationToken.None);

        Assert.True(ToolPayload(response!).IsError());
        Assert.Contains("未知工具", ToolText(response!));
    }

    [Fact]
    public async Task AP220_ReportAndListAgentActivities_RoundTrip()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var reported = await mcp.HandleAsync(ToolRequest("report_agent_activity", new
        {
            projectName = "Agent Pilot",
            agentName = "Work Buddy",
            issueKey = "AP-220",
            startedAt = "2026-12-26T03:00:00Z",
            finishedAt = "2026-12-26T03:10:00Z",
            summary = "AP-220 处理日志测试"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(reported!).IsError());
        var node = Structured(reported!)!;
        Assert.Equal("Agent Pilot", node["projectName"]!.GetValue<string>());
        Assert.Equal("Work Buddy", node["agentName"]!.GetValue<string>());
        Assert.Equal("AP-220", node["issueKey"]!.GetValue<string>());

        var listed = await mcp.HandleAsync(ToolRequest("list_agent_activities", new
        {
            search = "Work Buddy",
            sortBy = "processedAt",
            sortDir = "desc",
            page = 1,
            pageSize = 10
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(listed!).IsError());
        Assert.True(Structured(listed!)!["total"]!.GetValue<int>() >= 1);
        Assert.Contains("AP-220 处理日志测试", ToolText(listed!));

        var bad = await mcp.HandleAsync(ToolRequest("report_agent_activity", new
        {
            projectName = "Agent Pilot",
            startedAt = "2026-12-26T03:10:00Z",
            finishedAt = "2026-12-26T03:00:00Z"
        }), adminId, CancellationToken.None);
        Assert.True(ToolPayload(bad!).IsError());
        Assert.Contains("结束时间不能早于开始时间", ToolText(bad!));
    }

    private static async Task<(McpService Mcp, AppDbContext Context, SharedKit.AspNetCore.Caching.IAppCache Cache, int AdminId)> CreateWithCacheAsync(TestDatabase database)
    {
        var cache = new SharedKit.AspNetCore.Caching.RedisAppCache(
            new SharedKit.AspNetCore.Caching.CacheOptions { Enabled = true, ConnectionString = string.Empty },
            Microsoft.Extensions.Logging.Abstractions.NullLogger<SharedKit.AspNetCore.Caching.RedisAppCache>.Instance);
        var context = database.CreateContext(cache);
        var access = new ProjectAccessService(context);
        var mapper = TestDatabase.CreateMapper();
        var sprints = new SprintService(context, access);
        var mcp = new McpService(
            context,
            new ProjectService(context, access, mapper),
            access,
            new IssueService(context, access, mapper),
            new CommentService(context, access, mapper),
            new BoardService(context, access, sprints, mapper),
            new DashboardService(context, access),
            sprints,
            cache);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        return (mcp, context, cache, adminId);
    }

    [Fact]
    public async Task AP240_ReadToolsUseCache_AndWritesInvalidateIt()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, cache, adminId) = await CreateWithCacheAsync(database);
        await using var _ = context;
        using var __ = cache as IDisposable;

        var created = await mcp.HandleAsync(ToolRequest("create_issue", new
        {
            projectKey = "DEMO",
            title = "AP-240 缓存测试",
            description = "<p>cache</p>"
        }), adminId, CancellationToken.None);
        var issueKey = Structured(created!)!["key"]!.GetValue<string>();

        // 第一次读取回填缓存，第二次命中缓存（JSON 往返后结构完整）
        var first = await mcp.HandleAsync(ToolRequest("get_issue", new { issueKey }), adminId, CancellationToken.None);
        var second = await mcp.HandleAsync(ToolRequest("get_issue", new { issueKey }), adminId, CancellationToken.None);
        Assert.Equal(issueKey, Structured(second!)!["key"]!.GetValue<string>());
        Assert.Equal("AP-240 缓存测试", Structured(second!)!["title"]!.GetValue<string>());
        Assert.Empty(Structured(second!)!["comments"]!.AsArray());

        // 写操作（add_comment）会刷新工单更新时间并递增项目作用域版本号，读缓存立即失效
        var commented = await mcp.HandleAsync(
            ToolRequest("add_comment", new { issueKey, body = "AP-240 轻量写入测试" }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(commented!).IsError());

        var afterComment = await mcp.HandleAsync(ToolRequest("get_issue", new { issueKey }), adminId, CancellationToken.None);
        var comments = Structured(afterComment!)!["comments"]!.AsArray();
        Assert.Single(comments);
        Assert.Equal("AP-240 轻量写入测试", comments[0]!["body"]!.GetValue<string>());

        var listedComments = await mcp.HandleAsync(
            ToolRequest("list_comments", new { issueKey }), adminId, CancellationToken.None);
        Assert.Contains("AP-240 轻量写入测试", ToolText(listedComments!));

        // update_issue 后 get_issue 命中新版本缓存
        var updated = await mcp.HandleAsync(ToolRequest("update_issue", new
        {
            issueKey,
            title = "AP-240 缓存更新"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(updated!).IsError());
        var afterUpdate = await mcp.HandleAsync(ToolRequest("get_issue", new { issueKey }), adminId, CancellationToken.None);
        Assert.Equal("AP-240 缓存更新", Structured(afterUpdate!)!["title"]!.GetValue<string>());
    }

    [Fact]
    public async Task AP240_ListIssues_PaginatesInDatabase_AndMoveStillWorksWithLightTarget()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var page1 = Structured((await mcp.HandleAsync(ToolRequest("list_issues", new
        {
            projectKey = "DEMO", page = 1, pageSize = 2, sort = "updated"
        }), adminId, CancellationToken.None))!)!;
        var page2 = Structured((await mcp.HandleAsync(ToolRequest("list_issues", new
        {
            projectKey = "DEMO", page = 2, pageSize = 2, sort = "updated"
        }), adminId, CancellationToken.None))!)!;

        Assert.True(page1["total"]!.GetValue<int>() >= 2);
        Assert.Equal(page1["total"]!.GetValue<int>(), page2["total"]!.GetValue<int>());
        var ids1 = page1["items"]!.AsArray().Select(item => item!["id"]!.GetValue<int>()).ToList();
        var ids2 = page2["items"]!.AsArray().Select(item => item!["id"]!.GetValue<int>()).ToList();
        Assert.True(ids1.Count <= 2);
        Assert.DoesNotContain(ids1[0], ids2);

        // 轻量定位路径下 move_issue 通过列名移动仍然正常
        var created = await mcp.HandleAsync(ToolRequest("create_issue", new
        {
            projectKey = "DEMO", title = "AP-240 轻量移动测试"
        }), adminId, CancellationToken.None);
        var issueKey = Structured(created!)!["key"]!.GetValue<string>();
        var moved = await mcp.HandleAsync(ToolRequest("move_issue", new
        {
            issueKey, columnName = "In Progress"
        }), adminId, CancellationToken.None);
        Assert.False(ToolPayload(moved!).IsError());
        Assert.Equal("InProgress", Structured(moved!)!["columnCategory"]!.GetValue<string>());
    }

    [Fact]
    public async Task AP211_AgentManagementTools_RegisterReportAndAckCommand()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, adminId) = await CreateAsync(database);
        await using var _ = context;

        var registered = Structured((await mcp.HandleAsync(ToolRequest("register_agent", new
        {
            name = "Work Buddy", agentType = "WorkBuddy"
        }), adminId, CancellationToken.None))!)!;
        Assert.Equal("Work Buddy", registered["name"]!.GetValue<string>());
        Assert.Equal("idle", registered["status"]!.GetValue<string>());

        var reported = Structured((await mcp.HandleAsync(ToolRequest("report_agent_status", new
        {
            name = "Work Buddy", status = "working", currentIssueKey = "AP-211", currentTask = "实现 Agent 管理模块"
        }), adminId, CancellationToken.None))!)!;
        Assert.Equal("working", reported["status"]!.GetValue<string>());
        Assert.Equal("AP-211", reported["currentIssueKey"]!.GetValue<string>());
        Assert.Equal("实现 Agent 管理模块", reported["currentTask"]!.GetValue<string>());
        Assert.True(reported["durationSeconds"]!.GetValue<long>() >= 0);

        var heartbeat = Structured((await mcp.HandleAsync(ToolRequest("heartbeat", new
        {
            name = "Work Buddy"
        }), adminId, CancellationToken.None))!)!;
        Assert.Equal("working", heartbeat["status"]!.GetValue<string>());

        var heartbeatCheck = Structured((await mcp.HandleAsync(ToolRequest("check_agent_heartbeat", new
        {
            name = "Work Buddy"
        }), adminId, CancellationToken.None))!)!;
        Assert.Equal(300, heartbeatCheck["heartbeatIntervalSeconds"]!.GetValue<int>());
        Assert.Equal(1, heartbeatCheck["total"]!.GetValue<int>());
        Assert.Equal(0, heartbeatCheck["overdueCount"]!.GetValue<int>());
        var checkedAgent = heartbeatCheck["agents"]![0]!;
        Assert.Equal("Work Buddy", checkedAgent["name"]!.GetValue<string>());
        Assert.False(checkedAgent["heartbeatOverdue"]!.GetValue<bool>());

        var agents = Structured((await mcp.HandleAsync(ToolRequest("list_agents", new
        {
            search = "AP-211"
        }), adminId, CancellationToken.None))!)!.AsArray();
        Assert.Single(agents);
        Assert.Equal("Work Buddy", agents[0]!["name"]!.GetValue<string>());

        var service = new AgentManagementService(context);
        var command = await service.CreateCommandAsync(
            new AgentPilot.Api.Contracts.CreateAgentCommandRequest("Work Buddy", "instruction", "请汇报当前进度"),
            adminId, CancellationToken.None);

        var commands = (await mcp.HandleAsync(ToolRequest("list_agent_commands", new
        {
            agentName = "Work Buddy", status = "pending"
        }), adminId, CancellationToken.None))!;
        Assert.False(ToolPayload(commands).IsError());
        var commandArray = Structured(commands)!.AsArray();
        Assert.Single(commandArray);
        Assert.Equal(command.Id, commandArray[0]!["id"]!.GetValue<long>());

        var acked = Structured((await mcp.HandleAsync(ToolRequest("ack_agent_command", new
        {
            commandId = command.Id, status = "done", result = "已汇报"
        }), adminId, CancellationToken.None))!)!;
        Assert.Equal("done", acked["status"]!.GetValue<string>());
        Assert.Equal("已汇报", acked["result"]!.GetValue<string>());
    }

    [Fact]
    public async Task AP303_Viewer_WriteTools_MoveIssueAndAddComment_AreRejected()
    {
        await using var database = await TestDatabase.CreateAsync();
        var (mcp, context, _) = await CreateAsync(database);
        await using var _db = context;

        var project = await context.Projects.SingleAsync(item => item.Key == "DEMO");
        var viewer = new User
        {
            Email = "viewer-ap303@sso.com",
            DisplayName = "AP303 Viewer",
            PasswordHash = "x",
            AvatarColor = "#64748b",
            CreatedAtUtc = DateTime.UtcNow
        };
        context.Users.Add(viewer);
        await context.SaveChangesAsync();
        context.ProjectMembers.Add(new ProjectMember
        {
            ProjectId = project.Id,
            UserId = viewer.Id,
            Role = ProjectRole.Viewer,
            JoinedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        var issue = await context.Issues.AsNoTracking().FirstAsync(item => item.ProjectId == project.Id);
        var targetColumn = await context.BoardColumns.AsNoTracking()
            .Where(item => item.ProjectId == project.Id && item.Id != issue.ColumnId)
            .OrderBy(item => item.SortOrder)
            .FirstAsync();
        var issueKey = $"{project.Key}-{issue.Number}";
        var commentCount = await context.Comments.AsNoTracking().CountAsync(item => item.IssueId == issue.Id);

        // Viewer 调用 move_issue：被权限校验拒绝，工单列不变。
        var move = await mcp.HandleAsync(
            ToolRequest("move_issue", new { issueKey, columnId = targetColumn.Id }), viewer.Id, CancellationToken.None);
        Assert.True(ToolPayload(move!).IsError());
        Assert.Contains("只读成员无法执行该操作", ToolText(move!));

        // Viewer 调用 add_comment：同样被拒绝，且不会写入评论。
        var comment = await mcp.HandleAsync(
            ToolRequest("add_comment", new { issueKey, body = "viewer 越权评论" }), viewer.Id, CancellationToken.None);
        Assert.True(ToolPayload(comment!).IsError());
        Assert.Contains("只读成员无法执行该操作", ToolText(comment!));

        await using var verify = database.CreateContext();
        var after = await verify.Issues.AsNoTracking().SingleAsync(item => item.Id == issue.Id);
        Assert.Equal(issue.ColumnId, after.ColumnId);
        Assert.Equal(commentCount, await verify.Comments.CountAsync(item => item.IssueId == issue.Id));
    }
}

internal static class McpTestJsonExtensions
{
    public static bool IsError(this JsonObject payload)
        => payload["isError"]?.GetValue<bool>() == true;
}
