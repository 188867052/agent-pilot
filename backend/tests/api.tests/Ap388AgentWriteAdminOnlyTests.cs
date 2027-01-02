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
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-388：AP-384 新增的 Agent 配置写口统一收口到 AP-374 平台管理员。
/// 覆盖 4 个 REST 写接口与 4 个 MCP 写工具「非平台管理员 403 / 平台管理员成功」。
/// </summary>
public sealed class Ap388AgentWriteAdminOnlyTests
{
    private static ClaimsPrincipal Principal(int userId) => new(new ClaimsIdentity(
        [new Claim(ClaimTypes.NameIdentifier, userId.ToString()), new Claim(ClaimTypes.Email, $"user{userId}@test")], "test"));

    private static T WithUser<T>(T controller, int userId) where T : ControllerBase
    {
        controller.ControllerContext = new ControllerContext { HttpContext = new DefaultHttpContext { User = Principal(userId) } };
        return controller;
    }

    private static AgentsController AgentsController(AppDbContext db, int userId)
        => WithUser(new AgentsController(new AgentManagementService(db), new PlatformAdminService(db),
            new ServiceCollection().BuildServiceProvider().GetRequiredService<IServiceScopeFactory>(),
            NullLogger<AgentsController>.Instance), userId);

    private static McpService CreateMcp(AppDbContext db)
    {
        var access = new ProjectAccessService(db);
        var mapper = TestDatabase.CreateMapper();
        var sprints = new SprintService(db, access);
        return new McpService(
            db,
            new ProjectService(db, access, mapper),
            access,
            new IssueService(db, access, mapper),
            new CommentService(db, access, mapper),
            new BoardService(db, access, sprints, mapper),
            new DashboardService(db, access),
            sprints,
            platformAdmins: new PlatformAdminService(db));
    }

    private static JsonElement ToolRequest(string tool, object? arguments = null)
        => JsonDocument.Parse(JsonSerializer.Serialize(new
        {
            jsonrpc = "2.0",
            id = 1,
            method = "tools/call",
            @params = new { name = tool, arguments = arguments ?? new { } }
        })).RootElement.Clone();

    private static JsonObject ToolPayload(JsonObject response)
        => response["result"]?.AsObject() ?? throw new InvalidOperationException("响应缺少 result。");

    private static bool IsError(JsonObject response)
        => ToolPayload(response)["isError"]?.GetValue<bool>() == true;

    private static string ToolText(JsonObject response)
        => ToolPayload(response)["content"]![0]!["text"]!.GetValue<string>();

    [Fact]
    public async Task RestWriteEndpoints_Forbidden_ForNonAdmin_AndAllowedForAdmin()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var normalId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        // 非平台管理员：4 个写接口全部 403。
        var normal = AgentsController(context, normalId);
        var roleError = await Assert.ThrowsAsync<DomainException>(() =>
            normal.SaveRolePrompt(new SaveAgentRolePromptRequest("开发 Agent", "越权提示词"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, roleError.StatusCode);
        var createError = await Assert.ThrowsAsync<DomainException>(() =>
            normal.CreateConfig(new CreateAgentRequest("AP388-Rogue", AgentType: "开发 Agent", Prompt: "越权新增"), CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, createError.StatusCode);

        // 管理员先建一个配置，供修改与复制使用。
        var admin = AgentsController(context, adminId);
        var created = await admin.CreateConfig(new CreateAgentRequest("AP388-Base", AgentType: "开发 Agent", Prompt: "初始提示词"), CancellationToken.None);
        var createdDto = Assert.IsType<AgentConfigDto>(Assert.IsType<OkObjectResult>(created.Result).Value);

        var updateError = await Assert.ThrowsAsync<DomainException>(() =>
            AgentsController(context, normalId).UpdateConfig(createdDto.Id, new UpdateAgentRequest("越权改名", null, null, null), CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, updateError.StatusCode);
        var duplicateError = await Assert.ThrowsAsync<DomainException>(() =>
            AgentsController(context, normalId).DuplicateConfig(createdDto.Id, "AP388-Copy-Rogue", CancellationToken.None));
        Assert.Equal(StatusCodes.Status403Forbidden, duplicateError.StatusCode);

        // 被拒绝的写操作没有落库。
        var stored = await context.Agents.AsNoTracking().SingleAsync(item => item.Name == "AP388-Base");
        Assert.Equal("初始提示词", stored.Prompt);
        Assert.False(await context.Agents.AnyAsync(item => item.Name == "AP388-Rogue" || item.Name == "AP388-Copy-Rogue"));
        var roleRow = await context.AgentRolePrompts.AsNoTracking().SingleAsync(item => item.Role == "开发 Agent");
        Assert.NotEqual("越权提示词", roleRow.Prompt);

        // 平台管理员：4 个写接口全部成功。
        var savedRole = await admin.SaveRolePrompt(new SaveAgentRolePromptRequest("开发 Agent", "AP-388 管理员提示词"), CancellationToken.None);
        var savedRoleDto = Assert.IsType<AgentRolePromptDto>(Assert.IsType<OkObjectResult>(savedRole.Result).Value);
        Assert.Equal("AP-388 管理员提示词", savedRoleDto.Prompt);

        var updated = await admin.UpdateConfig(createdDto.Id, new UpdateAgentRequest("AP388-Base 改名", null, "管理员提示词", null), CancellationToken.None);
        var updatedDto = Assert.IsType<AgentConfigDto>(Assert.IsType<OkObjectResult>(updated.Result).Value);
        Assert.Equal("AP388-Base 改名", updatedDto.DisplayName);
        Assert.Equal("管理员提示词", updatedDto.Prompt);

        var duplicated = await admin.DuplicateConfig(createdDto.Id, "AP388-Copy", CancellationToken.None);
        var duplicatedDto = Assert.IsType<AgentConfigDto>(Assert.IsType<OkObjectResult>(duplicated.Result).Value);
        Assert.Equal("AP388-Copy", duplicatedDto.Name);
        Assert.Equal("管理员提示词", duplicatedDto.Prompt);
        Assert.True(await context.Agents.AnyAsync(item => item.Name == "AP388-Copy"));
    }

    [Fact]
    public async Task McpWriteTools_Rejected_ForNonAdmin_AndAllowedForAdmin()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var normalId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var mcp = CreateMcp(context);

        // 非平台管理员：4 个写工具均返回 isError 且提示仅平台管理员可执行。
        var denied = new (string Tool, object Args)[]
        {
            ("create_agent", new { name = "AP388-Mcp-Rogue", agentType = "开发 Agent", prompt = "越权" }),
            ("update_agent", new { id = 1, prompt = "越权" }),
            ("duplicate_agent", new { id = 1, newName = "AP388-Mcp-Copy-Rogue" }),
            ("save_agent_role_prompt", new { role = "开发 Agent", prompt = "越权提示词" })
        };
        foreach (var (tool, args) in denied)
        {
            var response = await mcp.HandleAsync(ToolRequest(tool, args), normalId, CancellationToken.None);
            Assert.True(IsError(response!), $"工具 {tool} 应对非平台管理员拒绝。");
            Assert.Contains(PlatformAdminService.ForbiddenMessage, ToolText(response!));
        }
        Assert.False(await context.Agents.AnyAsync(item => item.Name.StartsWith("AP388-Mcp")));
        var roleRow = await context.AgentRolePrompts.AsNoTracking().SingleAsync(item => item.Role == "开发 Agent");
        Assert.NotEqual("越权提示词", roleRow.Prompt);

        // 只读工具对普通登录用户仍可用（不改变原有口径）。
        var list = await mcp.HandleAsync(ToolRequest("list_agent_configs"), normalId, CancellationToken.None);
        Assert.False(IsError(list!));

        // 平台管理员：4 个写工具全部成功并落库。
        var created = await mcp.HandleAsync(
            ToolRequest("create_agent", new { name = "AP388-Mcp-Base", agentType = "开发 Agent", prompt = "MCP 初始提示词" }),
            adminId, CancellationToken.None);
        Assert.False(IsError(created!));
        var createdDto = ToolPayload(created!)["structuredContent"]!.AsObject();
        var agentId = createdDto["id"]!.GetValue<long>();
        Assert.True(agentId > 0);

        var updated = await mcp.HandleAsync(
            ToolRequest("update_agent", new { id = agentId, prompt = "MCP 管理员提示词" }),
            adminId, CancellationToken.None);
        Assert.False(IsError(updated!));
        Assert.Equal("MCP 管理员提示词", ToolPayload(updated!)["structuredContent"]!["prompt"]!.GetValue<string>());

        var duplicated = await mcp.HandleAsync(
            ToolRequest("duplicate_agent", new { id = agentId, newName = "AP388-Mcp-Copy" }),
            adminId, CancellationToken.None);
        Assert.False(IsError(duplicated!));
        Assert.Equal("AP388-Mcp-Copy", ToolPayload(duplicated!)["structuredContent"]!["name"]!.GetValue<string>());

        var savedRole = await mcp.HandleAsync(
            ToolRequest("save_agent_role_prompt", new { role = "开发 Agent", prompt = "MCP 管理员角色提示词" }),
            adminId, CancellationToken.None);
        Assert.False(IsError(savedRole!));
        var storedRole = await context.AgentRolePrompts.AsNoTracking().SingleAsync(item => item.Role == "开发 Agent");
        Assert.Equal("MCP 管理员角色提示词", storedRole.Prompt);
        Assert.True(await context.Agents.AnyAsync(item => item.Name == "AP388-Mcp-Copy"));
    }
}
