using AgentPilot.Api.Contracts;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Tests;

public sealed class IssueQueryLimitTests
{
    [Fact]
    public async Task Query_RejectsOversizedResultSets()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);

        var limited = new IssueService(
            context, access, TestDatabase.CreateMapper(),
            Options.Create(new AgentPilotOptions { MaxIssuesPerQuery = 2 }),
            NullLogger<IssueService>.Instance);

        var error = await Assert.ThrowsAsync<DomainException>(
            () => limited.QueryAsync("OPS", memberId, new IssueQuery(), CancellationToken.None));
        Assert.Equal(StatusCodes.Status400BadRequest, error.StatusCode);
        Assert.Contains("筛选条件", error.Message);

        // 上限内的查询不受影响。
        var unlimited = new IssueService(
            context, access, TestDatabase.CreateMapper(),
            Options.Create(new AgentPilotOptions { MaxIssuesPerQuery = 100 }),
            NullLogger<IssueService>.Instance);
        var rows = await unlimited.QueryAsync("OPS", memberId, new IssueQuery(), CancellationToken.None);
        Assert.NotEmpty(rows);
    }

    [Fact]
    public async Task ListHistory_ClampsPageSizeToConfiguredMaximum()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var memberId = await TestSeed.UserIdAsync(context, TestSeed.MayaEmail);
        var issueId = await TestSeed.IssueIdAsync(context, "OPS", 1);

        var service = new IssueService(
            context, access, TestDatabase.CreateMapper(),
            Options.Create(new AgentPilotOptions { MaxHistoryPageSize = 2, DefaultHistoryPageSize = 2 }),
            NullLogger<IssueService>.Instance);

        var result = await service.ListHistoryAsync(issueId, memberId, 1, 9999, CancellationToken.None);
        Assert.Equal(2, result.PageSize);
        Assert.True(result.Items.Count <= 2);
    }
}
