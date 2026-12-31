using AgentPilot.Api.Data;
using Microsoft.EntityFrameworkCore;
using SharedKit.Data;

public partial class Program
{
    /// <summary>
    /// AP-296：/api/performance 概览存储过程的结果集契约（列名与列顺序固定，启动时用空窗口参数探测校验）。
    /// </summary>
    private static readonly StoredProcedureContract PerformanceOverviewContract = new()
    {
        ProcedureName = "spApiPerformance_GetOverview",
        ResultSets =
        [
            ["TotalCalls", "FailedCalls", "AverageMs", "MaxMs", "SlowCalls"],
            ["P50Ms", "P95Ms", "P99Ms"],
            ["Method", "Path", "Calls", "FailedCalls", "AverageMs", "P50Ms", "P95Ms", "P99Ms", "MaxMs", "LastSeenUnixMs"],
            ["RequestedAtUtc", "Method", "Path", "QueryString", "DurationMs", "StatusCode"],
        ],
        // 用 2100 年作为窗口起点（空窗口）探测结果集结构，避免启动时扫描真实数据。
        ProbeParameters = new Dictionary<string, object?>
        {
            ["@FromMs"] = 4102444800000L,
            ["@Term"] = string.Empty,
            ["@Pattern"] = "%%",
            ["@SlowThresholdMs"] = 1000L,
        },
    };

    /// <summary>AP-346：全项目 SQL 性能统计结果集契约。</summary>
    private static readonly StoredProcedureContract SqlPerformanceOverviewContract = new()
    {
        ProcedureName = "spSqlPerformance_GetOverview",
        ResultSets =
        [
            ["TotalExecutions", "FailedExecutions", "AverageMs", "P50Ms", "P95Ms", "P99Ms", "MaxMs", "SlowExecutions", "ObjectCount"],
            ["ObjectType", "ObjectName", "Executions", "FailedExecutions", "AverageMs", "P50Ms", "P95Ms", "P99Ms", "MaxMs", "LastExecutedUnixMs"],
            ["ExecutedAtUnixMs", "ObjectType", "ObjectName", "DurationMs", "Succeeded", "Operation", "ErrorMessage"],
        ],
        ProbeParameters = new Dictionary<string, object?>
        {
            ["@FromMs"] = 4102444800000L,
            ["@Term"] = string.Empty,
            ["@Pattern"] = "%%",
            ["@SortBy"] = "p95",
            ["@SortDir"] = "desc",
            ["@Page"] = 1,
            ["@PageSize"] = 10,
            ["@SlowThresholdMs"] = 1000L,
        },
    };

    /// <summary>AP-316：业务指标两个存储过程的结果集契约，空窗口参数探测列结构。</summary>
    private static readonly StoredProcedureContract[] BusinessMetricsContracts =
    [
        new()
        {
            ProcedureName = "spBusinessMetrics_GetStatusDwell",
            ResultSets = [["Status", "SampleCount", "AverageHours", "P50Hours", "P90Hours"]],
            ProbeParameters = new Dictionary<string, object?>
            {
                ["@FromUtc"] = new DateTime(2100, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                ["@ProjectKey"] = string.Empty,
            },
        },
        new()
        {
            ProcedureName = "spBusinessMetrics_GetAgentTrend",
            ResultSets = [["Date", "TotalRuns", "SuccessRuns", "AverageMinutes"]],
            ProbeParameters = new Dictionary<string, object?>
            {
                ["@FromUtc"] = new DateTime(2100, 1, 1, 0, 0, 0, DateTimeKind.Utc),
                ["@ProjectKey"] = string.Empty,
            },
        },
    ];

    /// <summary>启动前初始化：连接性检查 + 脚本式迁移（Tables / Schema 对齐 / Seeds / once）+ 存储过程更新与契约校验。</summary>
    private static async Task InitializeAsync(WebApplication app, IConfiguration configuration)
    {
        await using var scope = app.Services.CreateAsyncScope();
        var db = scope.ServiceProvider.GetRequiredService<AppDbContext>();

        await db.Database.OpenConnectionAsync();
        Console.WriteLine($"[mssql] database={db.Database.GetDbConnection().Database}");
        await db.Database.CloseConnectionAsync();

        var releaseRef = configuration["Release:Ref"];
        await DatabaseMigrations.ApplyAsync(
            db.Database.GetDbConnection(),
            Path.Combine(AppContext.BaseDirectory, "Migrations"),
            releaseRef);

        // AP-296：每次进程启动（= 每次发布启动）校验并全量 CREATE OR ALTER 存储过程脚本，
        // 记录写入 __MigrationLogs（ScriptType=StoredProcedure），随后校验结果集契约；失败即阻止启动。
        await StoredProcedureRunner.ApplyAsync(
            db.Database.GetDbConnection(),
            Path.Combine(AppContext.BaseDirectory, "Migrations", "StoredProcedures"),
            new StoredProcedureOptions
            {
                ReleaseRef = releaseRef,
                Contracts = [PerformanceOverviewContract, SqlPerformanceOverviewContract, .. BusinessMetricsContracts],
            });

        // AP-317：视图与存储过程一致，每次发布启动全量 CREATE OR ALTER 更新并写 __MigrationLogs。
        await ViewRunner.ApplyAsync(
            db.Database.GetDbConnection(),
            Path.Combine(AppContext.BaseDirectory, "Migrations", "Views"),
            new ViewOptions { ReleaseRef = releaseRef });
    }
}
