using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;

namespace AgentPilot.Api.Tests;

/// <summary>AP-266：Release 日志「环境」列（缺省回落项目默认 release 环境）与关联 release 工单编号。</summary>
public sealed class Ap266ReleaseLogEnvironmentTests
{
    [Fact]
    public async Task Add_EnvironmentFallsBackToProjectDefault_AndTicketKeyNormalizedAndSortable()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var access = new ProjectAccessService(context);
        var projects = new ProjectService(context, access, TestDatabase.CreateMapper());
        await projects.CreateAsync(adminId, new CreateProjectRequest("ENV", "环境项目", "描述"), CancellationToken.None);
        await projects.UpdateAsync("ENV", adminId,
            new UpdateProjectRequest("环境项目", "描述", adminId, null, null, "测试环境"), CancellationToken.None);

        var service = new ReleaseLogService(context);
        var day = new DateTime(2026, 12, 29, 0, 0, 0, DateTimeKind.Utc);

        // 未显式传环境：回落到项目「默认 release 环境」；工单编号小写入参归一为大写。
        var fallback = await service.AddAsync(new CreateReleaseLogRequest(
            "环境项目", "20261229T010000Z", 1024, day.AddMinutes(1), day.AddMinutes(2),
            Environment: null, ReleaseTicketKey: " ap-266 "), adminId, CancellationToken.None);
        Assert.Equal("测试环境", fallback.Environment);
        Assert.Equal("AP-266", fallback.ReleaseTicketKey);

        // 显式环境优先于项目默认值；不传工单编号时为 NULL。
        var explicitEnv = await service.AddAsync(new CreateReleaseLogRequest(
            "环境项目", "20261229T020000Z", 1024, day.AddMinutes(10), day.AddMinutes(11),
            Environment: " 生产环境 ", ReleaseTicketKey: null), adminId, CancellationToken.None);
        Assert.Equal("生产环境", explicitEnv.Environment);
        Assert.Null(explicitEnv.ReleaseTicketKey);

        // 项目不存在/未配置默认环境：环境为 NULL（历史兼容）。
        var noEnv = await service.AddAsync(new CreateReleaseLogRequest(
            "未配置项目", "20261229T030000Z", 1024, day.AddMinutes(20), day.AddMinutes(21)), adminId, CancellationToken.None);
        Assert.Null(noEnv.Environment);

        // 查询返回新字段，可按环境、Release 工单排序，搜索命中环境与工单编号。
        var byEnvDesc = await service.QueryAsync(null, "environment", "desc", 1, 20, CancellationToken.None);
        Assert.Equal(3, byEnvDesc.Total);
        Assert.Contains(byEnvDesc.Items, x => x.ReleaseId == "20261229T020000Z" && x.Environment == "生产环境");
        Assert.Contains(byEnvDesc.Items, x => x.ReleaseId == "20261229T010000Z" && x.Environment == "测试环境");
        Assert.Contains(byEnvDesc.Items, x => x.ReleaseId == "20261229T030000Z" && x.Environment == null);

        var byTicketAsc = await service.QueryAsync(null, "ticket", "asc", 1, 20, CancellationToken.None);
        Assert.Equal("AP-266", byTicketAsc.Items.Where(x => x.ReleaseTicketKey != null).Select(x => x.ReleaseTicketKey).Single());

        var searchEnv = await service.QueryAsync("生产环境", null, null, 1, 20, CancellationToken.None);
        Assert.Equal("20261229T020000Z", Assert.Single(searchEnv.Items).ReleaseId);
        var searchTicket = await service.QueryAsync("AP-266", null, null, 1, 20, CancellationToken.None);
        Assert.Equal("20261229T010000Z", Assert.Single(searchTicket.Items).ReleaseId);
    }

    [Fact]
    public async Task Add_InvalidTicketKeyOrTooLongEnvironment_ThrowsDomainException()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new ReleaseLogService(context);
        var day = new DateTime(2026, 12, 29, 0, 0, 0, DateTimeKind.Utc);

        await Assert.ThrowsAsync<DomainException>(() => service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", null, 1, day, day.AddMinutes(1), ReleaseTicketKey: "not a key!"), adminId, CancellationToken.None));
        await Assert.ThrowsAsync<DomainException>(() => service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", null, 1, day, day.AddMinutes(1), Environment: new string('环', 65)), adminId, CancellationToken.None));
    }
}
