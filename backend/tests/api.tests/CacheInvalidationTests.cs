using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

/// <summary>AP-224：写操作保存后自动递增对应缓存作用域版本号，保证写后读一致。</summary>
public sealed class CacheInvalidationTests
{
    [Fact]
    public async Task SaveChanges_BumpsAffectedScopes()
    {
        await using var database = await TestDatabase.CreateAsync();
        var cache = new RedisAppCache(new CacheOptions { Enabled = true }, NullLogger<RedisAppCache>.Instance);
        await using var context = database.CreateContext(cache);

        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Project("DEMO")));
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Projects));
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.SystemVariables));

        // 系统变量写入只失效系统变量作用域。
        var variables = new SystemVariableService(context);
        await variables.SetAsync(SystemVariableService.StatsRefreshSecondsKey, "7");
        Assert.Equal("1", await cache.GetVersionAsync(CacheScopes.SystemVariables));
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Project("DEMO")));

        // 问题修改失效项目作用域与项目列表（统计数）作用域。
        var project = await context.Projects.AsNoTracking().SingleAsync(p => p.Key == "DEMO");
        var issue = await context.Issues.FirstAsync(i => i.ProjectId == project.Id);
        issue.Title += "（缓存测试）";
        await context.SaveChangesAsync();
        Assert.Equal("1", await cache.GetVersionAsync(CacheScopes.Project("DEMO")));
        Assert.Equal("1", await cache.GetVersionAsync(CacheScopes.Projects));
        // 其它项目作用域不受影响。
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Project("OPS")));
    }

    [Fact]
    public async Task SaveChanges_BumpsProjectScopeForCommentsLinks_AndLogsScopeForLogRows()
    {
        await using var database = await TestDatabase.CreateAsync();
        var cache = new RedisAppCache(new CacheOptions { Enabled = true }, NullLogger<RedisAppCache>.Instance);
        await using var context = database.CreateContext(cache);
        var adminId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var issues = await context.Issues.AsNoTracking()
            .Where(i => i.Project!.Key == "DEMO")
            .OrderBy(i => i.Id)
            .Select(i => new { i.Id, i.ProjectId })
            .Take(2)
            .ToListAsync();
        Assert.True(issues.Count >= 2);

        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Project("DEMO")));
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Logs));

        // 评论写入 → 失效所属项目作用域（issue 详情/评论缓存）。
        context.Comments.Add(new Comment
        {
            IssueId = issues[0].Id,
            AuthorId = adminId,
            Body = "AP-224 cache invalidation",
            CreatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();
        Assert.Equal("1", await cache.GetVersionAsync(CacheScopes.Project("DEMO")));
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Logs));

        // 相关工单写入 → 双端所属项目作用域失效。
        context.IssueLinks.Add(new IssueLink
        {
            IssueId = issues[0].Id,
            RelatedIssueId = issues[1].Id,
            CreatedById = adminId,
            CreatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();
        Assert.Equal("2", await cache.GetVersionAsync(CacheScopes.Project("DEMO")));

        // 日志写入 → 失效 logs 作用域，不影响项目作用域。
        context.ReleaseLogs.Add(new ReleaseLog
        {
            ProjectName = "Agent Pilot",
            ReleaseId = "T20261226",
            PackageSizeBytes = 1,
            StartedAtUtc = DateTime.UtcNow,
            FinishedAtUtc = DateTime.UtcNow,
            ReportedByUserId = adminId,
            CreatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();
        Assert.Equal("1", await cache.GetVersionAsync(CacheScopes.Logs));
        Assert.Equal("2", await cache.GetVersionAsync(CacheScopes.Project("DEMO")));

        context.AgentActivityLogs.Add(new AgentActivityLog
        {
            ProjectName = "Agent Pilot",
            AgentName = "Work Buddy",
            IssueKey = "AP-224",
            ProcessedAtUtc = DateTime.UtcNow,
            StartedAtUtc = DateTime.UtcNow,
            FinishedAtUtc = DateTime.UtcNow,
            ReportedByUserId = adminId,
            CreatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();
        Assert.Equal("2", await cache.GetVersionAsync(CacheScopes.Logs));
    }
}
