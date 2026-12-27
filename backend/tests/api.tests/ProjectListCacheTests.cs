using System.Security.Claims;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

/// <summary>AP-256: 首页项目卡片统计不走 Redis 读缓存，状态变化后再次请求立即反映最新计数（无脏读）。</summary>
public sealed class ProjectListCacheTests
{
    [Fact]
    public async Task List_DoesNotUseReadCache_CountsReflectImmediateChange()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var access = new ProjectAccessService(context);
        var service = new ProjectService(context, access, TestDatabase.CreateMapper());
        // 启用状态的读缓存（无 Redis 连接时走进程内字典），若控制器仍走缓存则第二次请求会命中旧值。
        var cache = new RedisAppCache(new CacheOptions { Enabled = true, ConnectionString = "" }, NullLogger<RedisAppCache>.Instance);
        var controller = new ProjectsController(service, null!, cache)
        {
            ControllerContext = new ControllerContext
            {
                HttpContext = new DefaultHttpContext
                {
                    User = new ClaimsPrincipal(new ClaimsIdentity(
                        [new Claim(ClaimTypes.NameIdentifier, (await TestSeed.UserIdAsync(context, TestSeed.AdminEmail)).ToString())],
                        "test"))
                }
            }
        };

        var before = ((IReadOnlyList<AgentPilot.Api.Contracts.ProjectSummaryDto>)((OkObjectResult)(await controller.List(CancellationToken.None)).Result!).Value!).Single(item => item.Key == "DEMO");
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Projects));

        var demoId = await TestSeed.ProjectIdAsync(context, "DEMO");
        var reporterId = await TestSeed.UserIdAsync(context, TestSeed.AdminEmail);
        var inProgressColumnId = await TestSeed.ColumnIdAsync(context, "DEMO", "In Progress");
        context.Issues.Add(new Issue
        {
            ProjectId = demoId,
            Number = 998,
            Title = "AP-256 脏读回归验证",
            ColumnId = inProgressColumnId,
            ReporterId = reporterId,
            Type = IssueType.Task,
            Priority = IssuePriority.Medium,
            Rank = 100001,
            CreatedAtUtc = DateTime.UtcNow,
            UpdatedAtUtc = DateTime.UtcNow
        });
        await context.SaveChangesAsync();

        var after = ((IReadOnlyList<AgentPilot.Api.Contracts.ProjectSummaryDto>)((OkObjectResult)(await controller.List(CancellationToken.None)).Result!).Value!).Single(item => item.Key == "DEMO");
        Assert.Equal(before.InProgressCount + 1, after.InProgressCount);
        Assert.Equal(before.TodoCount, after.TodoCount);
        // 列表接口未触碰 projects 缓存作用域（没有读取缓存版本号，也没有写入缓存条目）。
        Assert.Equal("0", await cache.GetVersionAsync(CacheScopes.Projects));
    }
}
