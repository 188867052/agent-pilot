using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-310：REST 入参里不带时区标识的 UTC 时间字符串会被解析为 DateTimeKind.Unspecified，
/// 旧代码直接 ToUniversalTime() 在 +08 服务器上会再减 8 小时（Release 日志显示 07:36 而非 15:36）。
/// 统一约定：*Utc 入参无时区标识一律按 UTC 解释，Local 转 UTC。
/// </summary>
public sealed class TimezoneNormalizationTests
{
    [Fact]
    public void UtcTime_Normalize_TreatsUnspecifiedAsUtc_AndConvertsLocal()
    {
        var unspecified = new DateTime(2026, 12, 29, 7, 36, 54, DateTimeKind.Unspecified);
        var normalized = UtcTime.Normalize(unspecified);
        Assert.Equal(DateTimeKind.Utc, normalized.Kind);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 36, 54, DateTimeKind.Utc), normalized);

        var utc = new DateTime(2026, 12, 29, 7, 36, 54, DateTimeKind.Utc);
        Assert.Equal(utc, UtcTime.Normalize(utc));

        var local = new DateTime(2026, 12, 29, 15, 36, 54, DateTimeKind.Local);
        var converted = UtcTime.Normalize(local);
        Assert.Equal(DateTimeKind.Utc, converted.Kind);
        Assert.Equal(local.ToUniversalTime(), converted);
    }

    [Fact]
    public async Task ReleaseLog_AddAsync_UnspecifiedUtcInput_IsStoredAtSameUtcClockTime()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new ReleaseLogService(context);
        var started = new DateTime(2026, 12, 29, 7, 36, 54, DateTimeKind.Unspecified);
        var finished = new DateTime(2026, 12, 29, 7, 37, 18, DateTimeKind.Unspecified);

        var dto = await service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", "20261229T073654Z", 423_278, started, finished, 1855), adminId, CancellationToken.None);

        Assert.Equal(DateTimeKind.Utc, dto.StartedAtUtc.Kind);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 36, 54, DateTimeKind.Utc), dto.StartedAtUtc);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 37, 18, DateTimeKind.Utc), dto.FinishedAtUtc);

        await using var verify = database.CreateContext();
        var stored = await verify.ReleaseLogs.SingleAsync(item => item.Id == dto.Id);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 36, 54), stored.StartedAtUtc, TimeSpan.Zero);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 37, 18), stored.FinishedAtUtc, TimeSpan.Zero);
        Assert.Equal(1855, stored.UnavailableMs);
    }

    [Fact]
    public async Task AgentActivityLog_AddAsync_UnspecifiedUtcInput_IsStoredAsUtc()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentActivityLogService(context);
        var started = new DateTime(2026, 12, 29, 7, 10, 0, DateTimeKind.Unspecified);
        var finished = new DateTime(2026, 12, 29, 7, 20, 0, DateTimeKind.Unspecified);

        var dto = await service.AddAsync(new CreateAgentActivityLogRequest(
            "Agent Pilot", "Work Buddy", "AP-310", started, finished, "全项目时区排查"), adminId, CancellationToken.None);

        Assert.Equal(DateTimeKind.Utc, dto.StartedAtUtc.Kind);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 10, 0, DateTimeKind.Utc), dto.StartedAtUtc);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 20, 0, DateTimeKind.Utc), dto.FinishedAtUtc);
    }

    [Fact]
    public async Task AgentHeartbeat_HeartbeatAsync_UnspecifiedStartedAt_IsStoredAsUtc()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new AgentManagementService(context);
        var started = new DateTime(2026, 12, 29, 7, 0, 0, DateTimeKind.Unspecified);

        var dto = await service.HeartbeatAsync(
            new HeartbeatRequest("Work Buddy", "WorkBuddy", "working", "AP-310", "全项目时区排查", started),
            adminId, CancellationToken.None);

        Assert.NotNull(dto.WorkStartedAtUtc);
        Assert.Equal(DateTimeKind.Utc, dto.WorkStartedAtUtc!.Value.Kind);
        Assert.Equal(new DateTime(2026, 12, 29, 7, 0, 0, DateTimeKind.Utc), dto.WorkStartedAtUtc.Value);
    }
}
