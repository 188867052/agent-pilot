using AutoMapper;
using JiraLite.Api.Data;
using JiraLite.Api.Mapping;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;

namespace JiraLite.Api.Tests;

/// <summary>
/// 每个测试用独立的临时 SQLite 文件，跑一遍真实的 Migrations（Tables / Schema / Seeds），
/// 保证被测逻辑和线上启动路径完全一致。
/// </summary>
public sealed class TestDatabase : IAsyncDisposable
{
    private readonly string _directory;

    private TestDatabase(string directory, string databasePath, string migrationsPath, string migrationsRoot)
    {
        _directory = directory;
        DatabasePath = databasePath;
        MigrationsPath = migrationsPath;
        MigrationsRoot = migrationsRoot;
    }

    public string DatabasePath { get; }
    /// <summary>原始生产迁移目录，供 DATAFIX 脚本本身测试使用。</summary>
    public string MigrationsPath { get; }
    /// <summary>排除线上修复脚本后的干净基线目录。</summary>
    public string MigrationsRoot { get; }

    public static async Task<TestDatabase> CreateAsync()
    {
        var directory = Path.Combine(Path.GetTempPath(), "jira-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        var databasePath = Path.Combine(directory, "jira.db");
        var migrationsPath = ResolveMigrationsPath();

        var testMigrations = Path.Combine(directory, "migrations");
        var database = new TestDatabase(directory, databasePath, migrationsPath, testMigrations);
        // 线上 DataFix* / Remove* seed 属于针对既有库的幂等修复（改作者、删演示项目、清理成员等），
        // 不属于干净库基线；业务单元测试需要完整的演示项目与初始成员，因此在临时副本中排除。
        // DataFixSeedTests 会通过 ApplyRepairSeedAsync 单独验证这些修复脚本。
        CopyDirectory(migrationsPath, testMigrations);
        // JIRA-54：初始与修复脚本已搬到 once，干净基线仍需排除 DataFix* / Remove*，
        // 只保留 DemoAccounts / DemoWorkspace / ExtraProjects 等初始数据脚本。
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

        await using var context = database.CreateContext();
        await SqlitePragmas.EnableWalAsync(context);
        await MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), testMigrations);
        return database;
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
        await MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), MigrationsRoot);
    }

    public AppDbContext CreateContext()
    {
        var options = new DbContextOptionsBuilder<AppDbContext>()
            .UseSqlite($"Data Source={DatabasePath};Pooling=False")
            .AddInterceptors(new SqliteConnectionPragmaInterceptor())
            .Options;
        return new AppDbContext(options);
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

    /// <summary>AP-95: 供 ProjectService.Readme 使用的空 HttpClientFactory 测试桩。</summary>
    public static IHttpClientFactory CreateHttpClientFactory() => new StubHttpClientFactory();

    private sealed class StubHttpClientFactory : IHttpClientFactory
    {
        public HttpClient CreateClient(string name) => new HttpClient();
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

    public ValueTask DisposeAsync()
    {
        try
        {
            if (Directory.Exists(_directory))
                Directory.Delete(_directory, recursive: true);
        }
        catch (IOException)
        {
            // 临时目录清理失败不影响测试结论。
        }

        return ValueTask.CompletedTask;
    }
}
