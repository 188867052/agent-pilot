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

    private TestDatabase(string directory, string databasePath, string migrationsPath)
    {
        _directory = directory;
        DatabasePath = databasePath;
        MigrationsPath = migrationsPath;
    }

    public string DatabasePath { get; }
    public string MigrationsPath { get; }

    public static async Task<TestDatabase> CreateAsync()
    {
        var directory = Path.Combine(Path.GetTempPath(), "jira-tests", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(directory);
        var databasePath = Path.Combine(directory, "jira.db");
        var migrationsPath = ResolveMigrationsPath();

        var database = new TestDatabase(directory, databasePath, migrationsPath);
        await using var context = database.CreateContext();
        await SqlitePragmas.EnableWalAsync(context);
        await MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), migrationsPath);
        return database;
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
