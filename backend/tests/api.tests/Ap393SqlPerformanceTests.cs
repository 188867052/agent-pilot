using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>AP-393：SQL 性能概览存储过程优化回归——覆盖索引 + 全局最近秩分位数语义 + 窄表 Top50 宽列回取。</summary>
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
}
