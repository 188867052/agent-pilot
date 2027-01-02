using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-393：SQL 性能概览存储过程优化回归——
/// 1) 覆盖索引 + 全局/对象级最近秩分位数语义 + 窄表 Top50 宽列回取；
/// 2) 第二轮：对象级聚合 INT 代理键分区后分位值/计数/行数仍与最近秩口径一致（多对象、含失败样本、分页）；
/// 3) 连接生命周期：StoredProcedureQuery 使用独立连接，DbContext 释放后读取仍成功（消除 SingleFlight 跨请求 connection closed）。
/// </summary>
public sealed class Ap393SqlPerformanceTests
{
    [Fact]
    public async Task Migrations_AP393_CreatesDatabaseObjectExecutionLogsCoveringIndex()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var count = await context.Database.SqlQueryRaw<int>("""
            SELECT COUNT(*) AS [Value] FROM [sys].[indexes]
            WHERE [object_id] = OBJECT_ID(N'[system].[DatabaseObjectExecutionLogs]')
              AND [name] = N'IX_DatabaseObjectExecutionLogs_Perf_Cover'
              AND [is_disabled] = 0
            """).FirstAsync();

        Assert.Equal(1, count);
        var included = await context.Database.SqlQueryRaw<int>("""
            SELECT COUNT(*) AS [Value]
            FROM [sys].[index_columns] ic
            INNER JOIN [sys].[indexes] i ON i.[object_id] = ic.[object_id] AND i.[index_id] = ic.[index_id]
            WHERE ic.[object_id] = OBJECT_ID(N'[system].[DatabaseObjectExecutionLogs]')
              AND i.[name] = N'IX_DatabaseObjectExecutionLogs_Perf_Cover'
              AND ic.[is_included_column] = 1
            """).FirstAsync();
        Assert.Equal(5, included); // Id / ObjectType / ObjectName / DurationMs / Succeeded
    }

    [Fact]
    public async Task SqlPerformance_AP393_GlobalPercentilesMatchNearestRank()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var setup = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        // 10 个样本（n=10）：升序 10..1000 → 最近秩 P50=第 5 个 50、P95=第 10 个 1000、P99=第 10 个 1000。
        var durations = new long[] { 1000, 10, 90, 30, 70, 50, 40, 80, 20, 60 };
        for (var i = 0; i < durations.Length; i++)
        {
            setup.DatabaseObjectExecutionLogs.Add(new DatabaseObjectExecutionLog
            {
                ExecutedAtUtc = now.AddSeconds(-i),
                ExecutedAtUnixMs = now.AddSeconds(-i).ToUnixTimeMilliseconds(),
                ObjectType = "StoredProcedure",
                ObjectName = "dbo.spAp393PercentileProbe",
                DurationMs = durations[i],
                Succeeded = true,
                Operation = "ExecuteReader"
            });
        }
        await setup.SaveChangesAsync();

        await using var context = database.CreateContext();
        var service = new SqlPerformanceService(context);
        var result = await service.GetAsync("24h", "spAp393PercentileProbe", "p95", "desc", 1, 10, CancellationToken.None);

        Assert.Equal(10, result.Summary.TotalExecutions);
        Assert.Equal(50, result.Summary.P50Ms);
        Assert.Equal(1000, result.Summary.P95Ms);
        Assert.Equal(1000, result.Summary.P99Ms);
        Assert.Equal(145, result.Summary.AverageMs);
        var item = Assert.Single(result.Objects);
        Assert.Equal(50, item.P50Ms);
        Assert.Equal(1000, item.P95Ms);
    }

    [Fact]
    public async Task SqlPerformance_AP393_SlowExecutionsStillExposeOperationAndErrorFromWideColumns()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var setup = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        setup.DatabaseObjectExecutionLogs.Add(new DatabaseObjectExecutionLog
        {
            ExecutedAtUtc = now, ExecutedAtUnixMs = now.ToUnixTimeMilliseconds(),
            ObjectType = "StoredProcedure", ObjectName = "dbo.spAp393SlowProbe",
            DurationMs = 5000, Succeeded = false, Operation = "CleanupExecuteReaderAsync",
            ErrorMessage = "System.InvalidOperationException: The connection is closed."
        });
        await setup.SaveChangesAsync();

        await using var context = database.CreateContext();
        var service = new SqlPerformanceService(context);
        var result = await service.GetAsync("24h", "spAp393SlowProbe", "p95", "desc", 1, 10, CancellationToken.None);

        var slow = Assert.Single(result.SlowExecutions);
        Assert.Equal(5000, slow.DurationMs);
        Assert.False(slow.Succeeded);
        Assert.Equal("CleanupExecuteReaderAsync", slow.Operation);
        Assert.Contains("The connection is closed", slow.ErrorMessage ?? string.Empty);
    }

    [Fact]
    public async Task SqlPerformance_AP393_SurrogateKeyPartition_KeepsPerObjectAggregatesAndPaging()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var setup = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        // 3 个对象（含同名前缀、不同类型）、不同样本数（n=1/4/5，覆盖 ceil(p*n) 边界）与失败样本。
        var rows = new (string Type, string Name, long[] Durations, bool[] Failed)[]
        {
            ("StoredProcedure", "dbo.spAp393SurrogateA", new long[] { 10, 20, 30, 40 }, new[] { false, true, false, false }),
            ("StoredProcedure", "dbo.spAp393SurrogateB", new long[] { 100, 200, 300, 400, 500 }, new[] { false, false, false, false, true }),
            ("View", "dbo.vAp393SurrogateA", new long[] { 7 }, new[] { false }),
        };
        var seq = 0;
        foreach (var group in rows)
        {
            for (var i = 0; i < group.Durations.Length; i++)
            {
                seq++;
                var at = now.AddSeconds(-seq);
                setup.DatabaseObjectExecutionLogs.Add(new DatabaseObjectExecutionLog
                {
                    ExecutedAtUtc = at, ExecutedAtUnixMs = at.ToUnixTimeMilliseconds(),
                    ObjectType = group.Type, ObjectName = group.Name,
                    DurationMs = group.Durations[i], Succeeded = !group.Failed[i],
                    Operation = "ExecuteReader"
                });
            }
        }
        await setup.SaveChangesAsync();

        await using var context = database.CreateContext();
        var service = new SqlPerformanceService(context);
        // 第 1 页（按 p95 降序）：B(400) 在前、A(30) 其次、View(7) 最后。
        var page1 = await service.GetAsync("24h", "Ap393Surrogate", "p95", "desc", 1, 2, CancellationToken.None);
        Assert.Equal(3, page1.Total);
        Assert.Equal(2, page1.TotalPages);
        Assert.Equal(2, page1.Objects.Count);

        var a = Assert.Single(page1.Objects, o => o.ObjectName == "dbo.spAp393SurrogateA");
        Assert.Equal(4, a.Executions);
        Assert.Equal(1, a.FailedExecutions);
        Assert.Equal(25, a.AverageMs);
        Assert.Equal(20, a.P50Ms);   // ceil(4*0.50)=2 → 第 2 个
        Assert.Equal(40, a.P95Ms);   // ceil(4*0.95)=4 → 第 4 个
        Assert.Equal(40, a.P99Ms);
        Assert.Equal(40, a.MaxMs);

        var b = Assert.Single(page1.Objects, o => o.ObjectName == "dbo.spAp393SurrogateB");
        Assert.Equal(5, b.Executions);
        Assert.Equal(1, b.FailedExecutions);
        Assert.Equal(300, b.AverageMs);
        Assert.Equal(300, b.P50Ms);  // ceil(5*0.50)=3 → 第 3 个
        Assert.Equal(500, b.P95Ms);  // ceil(5*0.95)=5 → 第 5 个
        Assert.Equal(500, b.P99Ms);
        Assert.Equal(500, b.MaxMs);

        // 第 2 页：只剩 View 的单样本对象（P50=P95=P99=Max=7）。
        var page2 = await service.GetAsync("24h", "Ap393Surrogate", "p95", "desc", 2, 2, CancellationToken.None);
        var v = Assert.Single(page2.Objects);
        Assert.Equal("View", v.ObjectType);
        Assert.Equal(1, v.Executions);
        Assert.Equal(7, v.P50Ms);
        Assert.Equal(7, v.P95Ms);

        // 全局汇总：10 个样本，升序 7,10,20,30,40,100,200,300,400,500 → P50=第5个40、P95=第10个500、P99=500。
        Assert.Equal(10, page1.Summary.TotalExecutions);
        Assert.Equal(2, page1.Summary.FailedExecutions);
        Assert.Equal(40, page1.Summary.P50Ms);
        Assert.Equal(500, page1.Summary.P95Ms);
        Assert.Equal(500, page1.Summary.P99Ms);
    }

    [Fact]
    public async Task StoredProcedureQuery_AP393_OwnsConnection_ReadSucceedsAfterDbContextDisposed()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var setup = database.CreateContext())
        {
            var now = DateTimeOffset.UtcNow;
            setup.DatabaseObjectExecutionLogs.Add(new DatabaseObjectExecutionLog
            {
                ExecutedAtUtc = now, ExecutedAtUnixMs = now.ToUnixTimeMilliseconds(),
                ObjectType = "StoredProcedure", ObjectName = "dbo.spAp393LifetimeProbe",
                DurationMs = 123, Succeeded = true, Operation = "ExecuteReader"
            });
            await setup.SaveChangesAsync();
        }

        var context = database.CreateContext();
        var connection = context.Database.GetDbConnection();
        await connection.OpenAsync();
        var service = new SqlPerformanceService(context);
        // 模拟 SingleFlight 后台任务：请求已结束、DbContext（及其连接）已被释放后，工厂仍在读取存储过程结果。
        context.Dispose();
        Assert.Equal(System.Data.ConnectionState.Closed, connection.State);

        var result = await service.GetAsync("24h", "spAp393LifetimeProbe", "p95", "desc", 1, 10, CancellationToken.None);

        var item = Assert.Single(result.Objects);
        Assert.Equal(123, item.MaxMs);
        var slow = Assert.Single(result.SlowExecutions);
        Assert.Equal("ExecuteReader", slow.Operation);
    }
}
