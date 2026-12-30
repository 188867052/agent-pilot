using AutoMapper;
using AgentPilot.Api.Data;
using AgentPilot.Api.Mapping;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using ViewRunner = SharedKit.Data.ViewRunner;
using ViewOptions = SharedKit.Data.ViewOptions;

namespace AgentPilot.Api.Tests;

/// <summary>
/// 每个测试用独立的临时 SQL Server 数据库，跑一遍真实的 Migrations（Tables / Schema / Seeds），
/// 保证被测逻辑和线上启动路径完全一致。
/// </summary>
public sealed class TestDatabase : IAsyncDisposable
{
    private const string MasterConnectionString =
        "Server=localhost;Database=master;Trusted_Connection=True;TrustServerCertificate=True";

    private readonly string _directory;
    private readonly string _databaseName;

    private TestDatabase(string directory, string databaseName, string databasePath,
        string migrationsPath, string migrationsRoot)
    {
        _directory = directory;
        _databaseName = databaseName;
        DatabasePath = databasePath;
        MigrationsPath = migrationsPath;
        MigrationsRoot = migrationsRoot;
    }

    public string DatabasePath { get; }
    /// <summary>原始生产迁移目录，供 DATAFIX 脚本本身测试使用。</summary>
    public string MigrationsPath { get; }
    /// <summary>排除线上修复脚本后的干净基线目录。</summary>
    public string MigrationsRoot { get; }

    public string ConnectionString =>
        $"Server=localhost;Database={_databaseName};Trusted_Connection=True;TrustServerCertificate=True;MultipleActiveResultSets=True";

    public static async Task<TestDatabase> CreateAsync()
    {
        var directory = Path.Combine(Path.GetTempPath(), "jira-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        var databaseName = "agentpilot_test_" + Guid.NewGuid().ToString("N");
        var databasePath = databaseName; // 兼容旧测试里 DatabasePath 仅作标识的用法
        var migrationsPath = ResolveMigrationsPath();

        await using (var master = new SqlConnection(MasterConnectionString))
        {
            await master.OpenAsync();
            await using var command = master.CreateCommand();
            command.CommandText = $"CREATE DATABASE [{databaseName}];";
            await command.ExecuteNonQueryAsync();
        }

        var testMigrations = Path.Combine(directory, "migrations");
        var database = new TestDatabase(directory, databaseName, databasePath, migrationsPath, testMigrations);
        // 线上 DataFix* / Remove* seed 属于针对既有库的幂等修复（改作者、删演示项目、清理成员等），
        // 不属于干净库基线；业务单元测试需要完整的演示项目与初始成员，因此在临时副本中排除。
        // DataFixSeedTests 会通过 ApplyRepairSeedAsync 单独验证这些修复脚本。
        CopyDirectory(migrationsPath, testMigrations);
        var onceDirectory = Path.Combine(testMigrations, "once");
        foreach (var repairScript in Directory.GetFiles(onceDirectory, "*.sql")
                     .Where(path =>
                     {
                         var name = Path.GetFileName(path);
                         return name.StartsWith("DataFix", StringComparison.OrdinalIgnoreCase)
                             || name.StartsWith("Remove", StringComparison.OrdinalIgnoreCase);
                     }))
            File.Delete(repairScript);
        var orderPath = Path.Combine(onceDirectory, "_Order.txt");
        var orderLines = await File.ReadAllLinesAsync(orderPath);
        await File.WriteAllLinesAsync(orderPath, orderLines.Where(line =>
        {
            var name = line.Trim();
            return !name.StartsWith("DataFix", StringComparison.OrdinalIgnoreCase)
                && !name.StartsWith("Remove", StringComparison.OrdinalIgnoreCase);
        }));

        try
        {
            await using var context = database.CreateContext();
            await DatabaseMigrations.ApplyAsync(context.Database.GetDbConnection(), testMigrations);
            // AP-296：与 Program.Startup 一致，迁移之后更新存储过程并校验结果集契约。
            await SharedKit.Data.StoredProcedureRunner.ApplyAsync(
                context.Database.GetDbConnection(),
                Path.Combine(testMigrations, "StoredProcedures"),
                new SharedKit.Data.StoredProcedureOptions
                {
                    Contracts =
                    [
                        new SharedKit.Data.StoredProcedureContract
                        {
                            ProcedureName = "spApiPerformance_GetOverview",
                            ResultSets =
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
                        },
                    ],
                });
            // AP-317：与 Program.Startup 一致，迁移后全量创建/更新数据库视图。
            await ViewRunner.ApplyAsync(
                context.Database.GetDbConnection(),
                Path.Combine(testMigrations, "Views"),
                new ViewOptions());
            return database;
        }
        catch
        {
            await database.DropDatabaseAsync();
            throw;
        }
    }

    /// <summary>在干净基线上单独重放一个线上修复脚本（once），验证其效果与幂等性。</summary>
    public async Task ApplyRepairSeedAsync(string seedFileName)
    {
        var source = Path.Combine(MigrationsPath, "once", seedFileName);
        var target = Path.Combine(MigrationsRoot, "once", seedFileName);
        File.Copy(source, target, overwrite: true);
        var orderPath = Path.Combine(MigrationsRoot, "once", "_Order.txt");
        var lines = await File.ReadAllLinesAsync(orderPath);
        if (!lines.Any(line => line.Trim().Equals(seedFileName, StringComparison.OrdinalIgnoreCase)))
            await File.AppendAllTextAsync(orderPath, Environment.NewLine + seedFileName);
        await using var context = CreateContext();
        // once 脚本有 checksum 锁：测试幂等时需清除执行日志，强制再次执行同一脚本。
        await context.Database.ExecuteSqlRawAsync(
            "DELETE FROM [__MigrationLogs] WHERE [ScriptType] = 'Once' AND [Name] = {0}",
            "once/" + seedFileName);
        await DatabaseMigrations.ApplyAsync(context.Database.GetDbConnection(), MigrationsRoot);
    }

    public AppDbContext CreateContext(SharedKit.AspNetCore.Caching.IAppCache? cache = null)
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlServer(ConnectionString)
            .Options;
        return new AppDbContext(options, cache);
    }

    public static IMapper CreateMapper()
    {
        // 与 Program.Services 的注册方式保持一致：走 DI 容器解析 IMapper。
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddAutoMapper(cfg => cfg.AddProfile<ApiMappingProfile>());
        return services.BuildServiceProvider().GetRequiredService<IMapper>();
    }

    /// <summary>测试输出目录里没有 Migrations 时，沿目录向上找仓库里的 <c>backend/api/Migrations</c>。</summary>
    public static string ResolveMigrationsPath()
    {
        var direct = Path.Combine(AppContext.BaseDirectory, "Migrations");
        if (Directory.Exists(Path.Combine(direct, "Tables")))
            return direct;

        var directory = new DirectoryInfo(AppContext.BaseDirectory);
        for (var level = 0; level < 8 && directory is not null; level++)
        {
            var candidate = Path.Combine(directory.FullName, "api", "Migrations");
            if (Directory.Exists(Path.Combine(candidate, "Tables")))
                return candidate;
            directory = directory.Parent;
        }

        throw new DirectoryNotFoundException("Could not locate backend/api/Migrations from the test output directory.");
    }

    /// <summary>复制一份 Migrations，供需要改动脚本的迁移测试使用。</summary>
    public string CopyMigrations()
    {
        var target = Path.Combine(_directory, "migrations-copy");
        CopyDirectory(MigrationsPath, target);
        return target;
    }

    private static void CopyDirectory(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (var file in Directory.GetFiles(source))
            File.Copy(file, Path.Combine(target, Path.GetFileName(file)));
        foreach (var directory in Directory.GetDirectories(source))
            CopyDirectory(directory, Path.Combine(target, Path.GetFileName(directory)));
    }

    private async Task DropDatabaseAsync()
    {
        await using var master = new SqlConnection(MasterConnectionString);
        await master.OpenAsync();
        await using var command = master.CreateCommand();
        command.CommandText = $"""
            IF DB_ID(N'{_databaseName}') IS NOT NULL
            BEGIN
                ALTER DATABASE [{_databaseName}] SET SINGLE_USER WITH ROLLBACK IMMEDIATE;
                DROP DATABASE [{_databaseName}];
            END
            """;
        command.CommandTimeout = 30;
        await command.ExecuteNonQueryAsync();
    }

    public async ValueTask DisposeAsync()
    {
        await DropDatabaseAsync();
        try
        {
            if (Directory.Exists(_directory))
                Directory.Delete(_directory, recursive: true);
        }
        catch (IOException)
        {
            // 临时目录清理失败不影响测试结论。
        }
    }
}
