using System.Net;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-202（优化性能 / MCP 慢调用）行为回归，只锁「有实测依据」的两处改造：
/// <list type="bullet">
/// <item>迭代统计改为数据库端 GROUP BY 聚合，四个统计字段必须与逐行手算一位不差；</item>
/// <item>SSO 会话校验的并发请求合并成一次外部往返（安全语义不变：撤销仍最迟
/// <c>SsoSessionCacheSeconds</c> 秒生效，只是同一会话不再重复问）。</item>
/// </list>
/// <para>
/// 说明：曾试过把列表的评论数 / 附件数从「每行两个 count 子查询」改成两条 GROUP BY 聚合，
/// 200 工单 × 3 评论的基准实测反而是子查询更快（SQLite 走 (IssueId, Id) 覆盖索引，
/// 批量聚合要扫全表再回传 200 行），故该改造已回退，这里不再保留对应断言。
/// </para>
/// </summary>
public sealed class Ap202QueryPerformanceTests
{
    private static AppDbContext CreateContext(TestDatabase database)
    {
        var builder = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite($"Data Source={database.DatabasePath};Pooling=False");
        return new AppDbContext(builder.Options);
    }

    [Fact]
    public async Task SprintStats_AggregateMatchesRowByRowCalculation()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = CreateContext(database);
        var access = new ProjectAccessService(context);
        var sprints = new SprintService(context, access);
        var project = await access.FindProjectAsync("DEMO", CancellationToken.None);

        var actual = await sprints.GetSprintsAsync(project, CancellationToken.None);
        Assert.NotEmpty(actual);

        // 逐行手算（改造前的路径）作为基准。
        var rows = await context.Issues
            .AsNoTracking()
            .Where(issue => issue.ProjectId == project.Id)
            .Select(issue => new
            {
                issue.SprintId,
                Points = issue.StoryPoints ?? 0,
                Done = issue.Column != null &&
                       (issue.Column.Category == ColumnCategory.Done || issue.Column.Category == ColumnCategory.Closed),
            })
            .ToListAsync();

        var counted = 0;
        foreach (var sprint in actual)
        {
            var scoped = rows.Where(row => row.SprintId == sprint.Id).ToList();
            Assert.Equal(scoped.Count, sprint.IssueCount);
            Assert.Equal(scoped.Count(row => row.Done), sprint.DoneCount);
            Assert.Equal(scoped.Sum(row => row.Points), sprint.TotalPoints);
            Assert.Equal(scoped.Where(row => row.Done).Sum(row => row.Points), sprint.DonePoints);
            counted += sprint.IssueCount;
        }

        // 聚合确实覆盖到了工单（否则四个字段会全为 0 而依然「相等」）。
        Assert.True(counted > 0, "演示数据里没有任何挂在迭代下的工单，测试需要重新选种子。");
    }

    /// <summary>SSO 校验用的假 HTTP：计数外部调用次数，并用闸门把并发请求攒在一起。</summary>
    private sealed class CountingHandler : HttpMessageHandler
    {
        private int _calls;
        private readonly TaskCompletionSource<bool> _release = new(TaskCreationOptions.RunContinuationsAsynchronously);

        public int Calls => Volatile.Read(ref _calls);

        public void Release() => _release.TrySetResult(true);

        protected override async Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Interlocked.Increment(ref _calls);
            await _release.Task.WaitAsync(cancellationToken);
            return new HttpResponseMessage(HttpStatusCode.OK)
            {
                Content = new StringContent("""{"active":true}""", System.Text.Encoding.UTF8, "application/json"),
            };
        }
    }

    private sealed class SingleClientFactory : IHttpClientFactory
    {
        public SingleClientFactory(HttpMessageHandler handler) => Client = new HttpClient(handler);

        public HttpClient Client { get; }

        public HttpClient CreateClient(string name) => Client;
    }

    private static SsoSessionValidator CreateValidator(HttpMessageHandler handler, IMemoryCache cache)
        => new(
            new SingleClientFactory(handler),
            Options.Create(new SsoOptions { ServerUrl = "http://sso.test" }),
            Options.Create(new AgentPilotOptions { SsoSessionCacheSeconds = 5 }),
            cache,
            NullLogger<SsoSessionValidator>.Instance);

    [Fact]
    public async Task SsoSessionCheck_ConcurrentRequests_ShareOneRoundTrip()
    {
        var handler = new CountingHandler();
        var validator = CreateValidator(handler, new MemoryCache(new MemoryCacheOptions()));

        // 同一会话的 8 个并发请求同时到达（此刻缓存已过期，改造前会打出 8 次外部往返，
        // 这正是线上「并行 worker 同一秒集中请求」时把请求拖成簇的原因）。
        var pending = Enumerable.Range(0, 8)
            .Select(_ => Task.Run(() => validator.IsActiveAsync("hash-ap202", CancellationToken.None)))
            .ToArray();

        await Task.Delay(300); // 让 8 个请求都挤进同一次校验
        handler.Release();

        var results = await Task.WhenAll(pending);
        Assert.All(results, Assert.True);
        Assert.Equal(1, handler.Calls);

        // 缓存有效期内不再问外部服务。
        Assert.True(await validator.IsActiveAsync("hash-ap202", CancellationToken.None));
        Assert.Equal(1, handler.Calls);

        // 空会话仍然直接拒绝，不会误放行。
        Assert.False(await validator.IsActiveAsync(" ", CancellationToken.None));
    }

    [Fact]
    public async Task SsoSessionCheck_RejectedWhenCheckFails()
    {
        var validator = CreateValidator(new ThrowingHandler(), new MemoryCache(new MemoryCacheOptions()));

        // SSO 不可达时必须拒绝，不能被「校验失败」当成「会话有效」。
        Assert.False(await validator.IsActiveAsync("hash-down", CancellationToken.None));
    }

    private sealed class ThrowingHandler : HttpMessageHandler
    {
        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
            => Task.FromException<HttpResponseMessage>(new HttpRequestException("sso down"));
    }
}
