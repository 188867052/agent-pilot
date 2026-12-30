using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;

namespace AgentPilot.Api.Tests;

/// <summary>AP-319：已登记 Release 日志回填 Release 工单编号。</summary>
public sealed class Ap319ReleaseTicketBackfillTests
{
    [Fact]
    public async Task UpdateTicketKey_NormalizesAndReflectsInQuery()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new ReleaseLogService(context);
        var day = new DateTime(2026, 12, 30, 0, 45, 36, DateTimeKind.Utc);

        var created = await service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", "20261230T004536Z", 1075756, day, day.AddSeconds(53),
            UnavailableMs: 3202, Environment: "生产环境"), adminId, CancellationToken.None);
        Assert.Null(created.ReleaseTicketKey);

        var updated = await service.UpdateTicketKeyAsync((int)created.Id, " ap-320 ", CancellationToken.None);
        Assert.Equal("AP-320", updated.ReleaseTicketKey);
        Assert.Equal(created.Id, updated.Id);

        var searched = await service.QueryAsync("AP-320", null, null, 1, 20, CancellationToken.None);
        Assert.Equal("20261230T004536Z", Assert.Single(searched.Items).ReleaseId);

        var cleared = await service.UpdateTicketKeyAsync((int)created.Id, null, CancellationToken.None);
        Assert.Null(cleared.ReleaseTicketKey);
    }

    [Fact]
    public async Task UpdateTicketKey_InvalidKeyOrMissingLog_ThrowsDomainException()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var service = new ReleaseLogService(context);
        var day = new DateTime(2026, 12, 30, 0, 45, 36, DateTimeKind.Utc);
        var created = await service.AddAsync(new CreateReleaseLogRequest(
            "Agent Pilot", "20261230T004536Z", 1, day, day.AddMinutes(1)), adminId, CancellationToken.None);

        var bad = await Assert.ThrowsAsync<DomainException>(() =>
            service.UpdateTicketKeyAsync((int)created.Id, "not a key!", CancellationToken.None));
        Assert.Equal(StatusCodes.Status400BadRequest, bad.StatusCode);

        var missing = await Assert.ThrowsAsync<DomainException>(() =>
            service.UpdateTicketKeyAsync(999999, "AP-320", CancellationToken.None));
        Assert.Equal(StatusCodes.Status404NotFound, missing.StatusCode);
    }
}
