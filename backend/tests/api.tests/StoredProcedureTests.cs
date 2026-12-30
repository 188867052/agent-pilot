using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.EntityFrameworkCore;
using SharedKit.Data;

namespace AgentPilot.Api.Tests;

/// <summary>AP-296：存储过程脚本格式校验、启动更新、幂等重跑、失败记录与结果集契约测试。</summary>
public sealed class StoredProcedureTests
{
    private const string ProcedureName = "spApiPerformance_GetOverview";

    private static StoredProcedureContract OverviewContract(IReadOnlyList<IReadOnlyList<string>>? resultSets = null) => new()
    {
        ProcedureName = ProcedureName,
        ResultSets = resultSets ??
        [
            ["TotalCalls", "FailedCalls", "AverageMs", "MaxMs", "SlowCalls"],
            ["P50Ms", "P95Ms", "P99Ms"],
            ["Method", "Path", "Calls", "FailedCalls", "AverageMs", "P50Ms", "P95Ms", "P99Ms", "MaxMs", "LastSeenUnixMs"],
            ["RequestedAtUtc", "Method", "Path", "QueryString", "DurationMs", "StatusCode"],
        ],
        ProbeParameters = new Dictionary<string, object?>
        {
            ["@FromMs"] = 4102444800000L,
            ["@Term"] = string.Empty,
            ["@Pattern"] = "%%",
            ["@SlowThresholdMs"] = 1000L,
        },
    };

    private static string CreateTempSpRoot(params (string FileName, string Content)[] scripts)
    {
        var root = Path.Combine(Path.GetTempPath(), "ap296-sp-" + Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(root);
        foreach (var (fileName, content) in scripts)
        {
            var normalized = content.Replace("\r\n", "\n");
            File.WriteAllBytes(Path.Combine(root, fileName), new System.Text.UTF8Encoding(false).GetBytes(normalized));
        }
        File.WriteAllBytes(Path.Combine(root, StoredProcedureValidator.OrderFileName),
            new System.Text.UTF8Encoding(false).GetBytes(string.Join("\n", scripts.Select(s => s.FileName)) + "\n"));
        return root;
    }

    [Fact]
    public void RepositoryScripts_PassStaticValidation()
    {
        var root = Path.Combine(TestDatabase.ResolveMigrationsPath(), "StoredProcedures");
        var result = StoredProcedureValidator.ValidateDirectory(root);

        Assert.True(result.IsValid, string.Join(Environment.NewLine, result.Errors));
        Assert.Equal(4, result.Scripts.Count);
        Assert.Equal(
            ["spApiPerformance_GetOverview.sql", "spBusinessMetrics_GetStatusDwell.sql", "spBusinessMetrics_GetAgentTrend.sql", "spSqlPerformance_GetOverview.sql"],
            result.Scripts.Select(s => s.FileName).ToArray());
        Assert.Contains(result.Scripts, s => s.ProcedureName == ProcedureName);
    }

    [Fact]
    public async Task BusinessMetricsProcedures_PassContractProbe()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var root = Path.Combine(TestDatabase.ResolveMigrationsPath(), "StoredProcedures");
        var probe = new Dictionary<string, object?>
        {
            ["@FromUtc"] = new DateTime(2100, 1, 1, 0, 0, 0, DateTimeKind.Utc),
            ["@ProjectKey"] = string.Empty,
        };
        await StoredProcedureRunner.ApplyAsync(
            context.Database.GetDbConnection(),
            root,
            new StoredProcedureOptions
            {
                Contracts =
                [
                    OverviewContract(),
                    new StoredProcedureContract
                    {
                        ProcedureName = "spBusinessMetrics_GetStatusDwell",
                        ResultSets = [["Status", "SampleCount", "AverageHours", "P50Hours", "P90Hours"]],
                        ProbeParameters = probe,
                    },
                    new StoredProcedureContract
                    {
                        ProcedureName = "spBusinessMetrics_GetAgentTrend",
                        ResultSets = [["Date", "TotalRuns", "SuccessRuns", "AverageMinutes"]],
                        ProbeParameters = probe,
                    },
                ],
            });
    }

    [Fact]
    public async Task ApplyAsync_RecordsStoredProcedureLog_AndIsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var root = Path.Combine(database.MigrationsPath, "StoredProcedures");
        // 清掉 TestDatabase.CreateAsync 启动时写入的记录，单独统计本测试的两次执行。
        await context.Database.ExecuteSqlRawAsync("DELETE FROM [dbo].[__MigrationLogs] WHERE [ScriptType] = 'StoredProcedure'");

        await StoredProcedureRunner.ApplyAsync(context.Database.GetDbConnection(), root,
            new StoredProcedureOptions { ReleaseRef = "ap296-test", Contracts = [OverviewContract()] });
        await StoredProcedureRunner.ApplyAsync(context.Database.GetDbConnection(), root,
            new StoredProcedureOptions { ReleaseRef = "ap296-test", Contracts = [OverviewContract()] });

        var logs = await context.Database
            .SqlQueryRaw<string>("SELECT [Name] AS [Value] FROM [dbo].[__MigrationLogs] WHERE [ScriptType] = 'StoredProcedure' AND [Status] = 'Applied'")
            .ToListAsync();
        Assert.Equal(2, logs.Count(name => name == "StoredProcedures/spApiPerformance_GetOverview.sql"));
        var audits = await context.Database
            .SqlQueryRaw<string>("SELECT [BatchId] AS [Value] FROM [dbo].[__MigrationLogs] WHERE [ScriptType] = 'StoredProcedure'")
            .ToListAsync();
        Assert.All(audits, batch => Assert.Equal("ap296-test", batch));
    }

    [Fact]
    public async Task ApplyAsync_RejectsInvalidScriptFormat_BeforeTouchingDatabase()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var root = CreateTempSpRoot(("spBad_Script.sql",
            "CREATE OR ALTER PROCEDURE [dbo].[spBad_Script] AS BEGIN SELECT * FROM [system].[ApiLogs]; END"));

        var exception = await Assert.ThrowsAsync<StoredProcedureValidationException>(() =>
            StoredProcedureRunner.ApplyAsync(context.Database.GetDbConnection(), root));

        Assert.Contains(exception.Errors, error => error.Contains("SET NOCOUNT ON"));
        Assert.Contains(exception.Errors, error => error.Contains("SELECT *"));
    }

    [Fact]
    public async Task ApplyAsync_RecordsFailedLog_WhenScriptDoesNotCompile()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var root = CreateTempSpRoot(("spBroken_Compile.sql",
            "CREATE OR ALTER PROCEDURE [dbo].[spBroken_Compile] AS BEGIN SET NOCOUNT ON; SELEC 1 AS [X]; END"));

        await Assert.ThrowsAnyAsync<Exception>(() =>
            StoredProcedureRunner.ApplyAsync(context.Database.GetDbConnection(), root));

        var failed = await context.Database
            .SqlQueryRaw<string>("SELECT [Message] AS [Value] FROM [dbo].[__MigrationLogs] WHERE [ScriptType] = 'StoredProcedure' AND [Status] = 'Failed' AND [Name] = 'StoredProcedures/spBroken_Compile.sql'")
            .ToListAsync();
        Assert.Single(failed);
        Assert.False(string.IsNullOrWhiteSpace(failed[0]));
    }

    [Fact]
    public async Task ApplyAsync_ThrowsContractException_WhenColumnsDoNotMatch()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var root = Path.Combine(database.MigrationsPath, "StoredProcedures");
        var wrong = OverviewContract([["TotalCalls", "RenamedColumn"], ["P50Ms", "P95Ms", "P99Ms"], ["Method"]]);

        var exception = await Assert.ThrowsAsync<StoredProcedureContractException>(() =>
            StoredProcedureRunner.ApplyAsync(context.Database.GetDbConnection(), root,
                new StoredProcedureOptions { Contracts = [wrong] }));
        Assert.Equal(ProcedureName, exception.ProcedureName);
    }

    [Fact]
    public async Task Procedure_ReturnsEmptyWindowAsZeros()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var service = new ApiPerformanceService(context);

        var result = await service.GetAsync("1h", null, null, null, 1, 10, CancellationToken.None);

        Assert.Equal(0, result.Summary.TotalCalls);
        Assert.Equal(0, result.Summary.AverageMs);
        Assert.Equal(0, result.Summary.P50Ms);
        Assert.Equal(0, result.Summary.P99Ms);
        Assert.Equal(0, result.Summary.SlowCalls);
        Assert.Empty(result.Endpoints);
    }

    [Fact]
    public async Task Procedure_MatchesNearestRankAndThresholdSemantics()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        // 10 个样本（9 成功 / 1 失败，1 个 >= 1000ms）：n=10 → P50=第 5 个、P95=第 10 个、P99=第 10 个。
        var durations = new long[] { 10, 20, 30, 40, 50, 60, 70, 80, 90, 1000 };
        for (var i = 0; i < durations.Length; i++)
        {
            context.ApiLogs.Add(new ApiLog
            {
                RequestedAtUtc = now.AddMinutes(-i - 1),
                RequestedAtUnixMs = now.AddMinutes(-i - 1).ToUnixTimeMilliseconds(),
                Method = "GET",
                Path = "/api/demo",
                RouteTemplate = "/api/demo",
                StatusCode = i == 0 ? 500 : 200,
                DurationMs = durations[i],
                Succeeded = i != 0,
                ResponseBytes = 0,
            });
        }
        await context.SaveChangesAsync();
        var service = new ApiPerformanceService(context);

        var result = await service.GetAsync("24h", null, null, null, 1, 10, CancellationToken.None);

        Assert.Equal(10, result.Summary.TotalCalls);
        Assert.Equal(1, result.Summary.FailedCalls);
        Assert.Equal(145, result.Summary.AverageMs);
        Assert.Equal(50, result.Summary.P50Ms);
        Assert.Equal(1000, result.Summary.P95Ms);
        Assert.Equal(1000, result.Summary.P99Ms);
        Assert.Equal(1000, result.Summary.MaxMs);
        Assert.Equal(1, result.Summary.SlowCalls);
        var endpoint = Assert.Single(result.Endpoints);
        Assert.Equal(10, endpoint.Calls);
        Assert.Equal(1, endpoint.FailedCalls);
        Assert.Equal(50, endpoint.P50Ms);
        Assert.Equal(1000, endpoint.P95Ms);
        Assert.Equal(1000, endpoint.MaxMs);
    }
}
