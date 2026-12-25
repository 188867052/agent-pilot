using AgentPilot.Api.Infrastructure;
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
}
