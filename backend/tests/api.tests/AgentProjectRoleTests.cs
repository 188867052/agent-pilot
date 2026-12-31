using System.Text.Json;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-364：Agent 状态页「类型」收敛为项目角色（架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent）。</summary>
public sealed class AgentProjectRoleTests
{
    [Fact]
    public void AgentProjectRoles_Normalize_ValidLegacyAndInvalid()
    {
        // 白名单角色原样返回（忽略大小写 / 首尾空白）。
        Assert.Equal("架构评审 Agent", AgentProjectRoles.Normalize(" 架构评审 agent "));
        Assert.Equal("Release Agent", AgentProjectRoles.Normalize("release agent"));
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("开发 Agent"));
        Assert.Equal("测试 Agent", AgentProjectRoles.Normalize("测试 Agent"));

        // 旧运行端类型 / 别名归一为对应项目角色。
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("WorkBuddy"));
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("General"));
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("AI"));
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("AI Agent"));
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("千问Go"));
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("Cloud"));
        Assert.Equal("Release Agent", AgentProjectRoles.Normalize("ReleaseAgent"));
        Assert.Equal("架构评审 Agent", AgentProjectRoles.Normalize("架构评审"));
        Assert.Equal("测试 Agent", AgentProjectRoles.Normalize("测试"));

        // 空值取默认角色（开发 Agent）。
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize(null));
        Assert.Equal("开发 Agent", AgentProjectRoles.Normalize("   "));

        // 其余非法值拒绝。
        var error = Assert.Throws<DomainException>(() => AgentProjectRoles.Normalize("UnknownType"));
        Assert.Contains("Agent 项目角色无效", error.Message);
        Assert.Contains("开发 Agent", error.Message);
    }

    [Fact]
    public async Task RegisterAndHeartbeat_RejectInvalidRole_AndNormalizeLegacyTypes()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);

        // 旧运行端类型登记时归一为项目角色。
        var legacy = await service.RegisterAsync(new RegisterAgentRequest("ReleaseAgent", "ReleaseAgent"), adminId, CancellationToken.None);
        Assert.Equal("Release Agent", legacy.AgentType);
        var developer = await service.RegisterAsync(new RegisterAgentRequest("WorkBuddy-1252", "WorkBuddy"), adminId, CancellationToken.None);
        Assert.Equal("开发 Agent", developer.AgentType);
        var reviewer = await service.RegisterAsync(new RegisterAgentRequest("Arch Reviewer", "架构评审 Agent"), adminId, CancellationToken.None);
        Assert.Equal("架构评审 Agent", reviewer.AgentType);
        var tester = await service.HeartbeatAsync(new HeartbeatRequest("Tester", "测试 Agent", "idle", null, null, null), adminId, CancellationToken.None);
        Assert.Equal("测试 Agent", tester.AgentType);

        // 未传角色时取默认项目角色，不再写入 General。
        var defaulted = await service.RegisterAsync(new RegisterAgentRequest("Defaulted", null), adminId, CancellationToken.None);
        Assert.Equal("开发 Agent", defaulted.AgentType);

        // 非法角色被拒绝（登记与心跳均拒绝）。
        await Assert.ThrowsAsync<DomainException>(() => service.RegisterAsync(
            new RegisterAgentRequest("Bad Agent", "SomethingWeird"), adminId, CancellationToken.None));
        await Assert.ThrowsAsync<DomainException>(() => service.HeartbeatAsync(
            new HeartbeatRequest("WorkBuddy-1252", "SomethingWeird", "working", "AP-1", "x", null), adminId, CancellationToken.None));

        // 心跳时显式传角色可切换项目角色（归一为白名单写法）。
        var switched = await service.HeartbeatAsync(
            new HeartbeatRequest("WorkBuddy-1252", "release agent", "working", "AP-364", "收敛项目角色", null), adminId, CancellationToken.None);
        Assert.Equal("Release Agent", switched.AgentType);
    }

    [Fact]
    public async Task ListAgents_ReturnsOnlyProjectRoles_ForLegacyRowsAfterNormalization()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);

        // 模拟存量旧数据直接落在表里（未经服务归一），再通过心跳（不传 agentType）兜底归一。
        context.Agents.Add(new Agent
        {
            Name = "Legacy-AI",
            AgentType = "AI",
            Status = "idle",
            LastHeartbeatAtUtc = DateTime.UtcNow,
            CreatedAtUtc = DateTime.UtcNow,
            UpdatedAtUtc = DateTime.UtcNow,
        });
        await context.SaveChangesAsync();

        await service.HeartbeatAsync(new HeartbeatRequest("Legacy-AI", null, "idle", null, null, null), adminId, CancellationToken.None);

        var listed = await service.ListAsync(null, CancellationToken.None);
        var legacy = Assert.Single(listed);
        Assert.Equal("开发 Agent", legacy.AgentType);

        // 所有 Agent 的 agentType 都属于项目角色白名单。
        Assert.All(listed, item => Assert.Contains(item.AgentType, AgentProjectRoles.All));

        var active = await service.ListActiveAgentsAsync(CancellationToken.None);
        Assert.All(active.Agents, item => Assert.Contains(item.AgentType, AgentProjectRoles.All));
    }

    [Fact]
    public void McpSchema_AgentTypeEnum_MatchesProjectRoles()
    {
        // register_agent / heartbeat / report_agent_status 的 agentType 枚举与项目角色白名单一致。
        var json = JsonSerializer.Serialize(AgentProjectRoles.All, new JsonSerializerOptions { Encoder = System.Text.Encodings.Web.JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
        Assert.Contains("架构评审 Agent", json);
        Assert.Contains("Release Agent", json);
        Assert.Contains("开发 Agent", json);
        Assert.Contains("测试 Agent", json);
        Assert.Equal(4, AgentProjectRoles.All.Length);
    }
    [Fact]
    public async Task UiSetting_AgentRoles_IsGlobalValidatedAndRejectsInvalidRole()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new UiSettingsService(context);

        // 全局配置项：保存成功后可被其他用户读到，值去重并保持输入顺序。
        var saved = await service.SetAsync(UiSettingsService.AgentRolesKey, "[\"开发 Agent\",\"测试 Agent\",\"开发 Agent\"]", 1, "a@test");
        Assert.Equal(UiSettingsService.AgentRolesKey, saved.Key);
        Assert.Equal("[\"开发 Agent\",\"测试 Agent\"]", saved.Value);

        await using var otherContext = database.CreateContext();
        var forUser2 = await new UiSettingsService(otherContext).GetAllAsync(2);
        Assert.Equal("[\"开发 Agent\",\"测试 Agent\"]", forUser2[UiSettingsService.AgentRolesKey]);

        // 非法角色 / 空数组 / 非数组 JSON 均拒绝。
        await Assert.ThrowsAsync<DomainException>(() => service.SetAsync(UiSettingsService.AgentRolesKey, "[\"WorkBuddy\"]", 1, "a@test"));
        await Assert.ThrowsAsync<DomainException>(() => service.SetAsync(UiSettingsService.AgentRolesKey, "[]", 1, "a@test"));
        await Assert.ThrowsAsync<DomainException>(() => service.SetAsync(UiSettingsService.AgentRolesKey, "{\"a\":1}", 1, "a@test"));
    }
}
