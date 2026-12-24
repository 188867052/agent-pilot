using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

public sealed class MigrationRunnerTests
{
    [Fact]
    public async Task ApplyAsync_CreatesSchemaAndSeedsDemoWorkspace()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        Assert.Equal(5, await context.Users.CountAsync());
        // DemoWorkspace 的 DEMO/OPS 加上 ExtraProjects 的 QUANT/SSO/JIRA/WORKSPACE。
        Assert.Equal(6, await context.Projects.CountAsync());
        Assert.Equal(24, await context.Issues.CountAsync(issue => issue.Project!.Key == "DEMO"));
        Assert.Equal(5, await context.Issues.CountAsync(issue => issue.Project!.Key == "OPS"));

        var demo = await context.Projects.Include(project => project.Columns).SingleAsync(project => project.Key == "DEMO");
        Assert.Equal(
            ["Draft", "To Do", "In Progress", "In Review", "Done", "Closed"],
            demo.Columns.OrderBy(column => column.SortOrder).Select(column => column.Name));

        Assert.Single(await context.Sprints.Where(sprint => sprint.Project!.Key == "DEMO" && sprint.State == SprintState.Active).ToListAsync());
        Assert.True(await context.Comments.AnyAsync());
        Assert.True(await context.Attachments.AnyAsync());
    }

    [Fact]
    public async Task ApplyAsync_IsIdempotent()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        await MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), database.MigrationsRoot);
        await MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), database.MigrationsRoot);

        Assert.Equal(5, await context.Users.CountAsync());
        Assert.Equal(29, await context.Issues.CountAsync());
        Assert.Equal(7, await context.Comments.CountAsync());
    }

    [Fact]
    public async Task SeededPasswordHash_MatchesDocumentedPassword()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var admin = await context.Users.SingleAsync(user => user.Email == "admin@jira.local");
        var hasher = new PasswordHasher<User>();

        Assert.True(hasher.VerifyHashedPassword(admin, admin.PasswordHash, "Passw0rd!"));
        Assert.False(hasher.VerifyHashedPassword(admin, admin.PasswordHash, "wrong-password"));
    }

    [Fact]
    public async Task ApplyAsync_RejectsModifiedOnceScript()
    {
        await using var database = await TestDatabase.CreateAsync();
        var migrations = database.CopyMigrations();
        var onceDirectory = Path.Combine(migrations, "once");
        var scriptPath = Path.Combine(onceDirectory, "First_once.sql");
        await File.WriteAllTextAsync(scriptPath, "CREATE TABLE [OnceProbe] ([Id] INTEGER PRIMARY KEY);");
        await File.AppendAllTextAsync(Path.Combine(onceDirectory, "_Order.txt"), $"{Environment.NewLine}First_once.sql");

        await using (var context = database.CreateContext())
        {
            await MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), migrations);
            var tables = await context.Database
                .SqlQueryRaw<string>("SELECT [name] AS [Value] FROM sqlite_master WHERE [type] = 'table'")
                .ToListAsync();
            Assert.Contains("OnceProbe", tables);
        }

        await File.AppendAllTextAsync(scriptPath, $"{Environment.NewLine}-- changed after execution");
        await using (var context = database.CreateContext())
        {
            var exception = await Assert.ThrowsAsync<InvalidOperationException>(
                () => MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), migrations));
            Assert.Contains("has changed after execution", exception.Message);
        }
    }

    [Fact]
    public async Task ApplyAsync_RecordsEveryScriptInMigrationLog()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var names = await context.Database
            .SqlQueryRaw<string>("SELECT [Name] AS [Value] FROM [__MigrationLogs] WHERE [ScriptType] = 'Init'")
            .ToListAsync();

        Assert.Contains("Tables/Issues.sql", names);
        Assert.Contains("Tables/Attachments.sql", names);
    }

    /// <summary>
    /// AP-192 回归：线上老库的 ApiLogs 没有 MCP 列。表脚本会被逐字执行且早于补列同步，
    /// 一旦脚本在新增列上建索引，老库启动就会抛 "no such column" 并让服务崩溃循环。
    /// </summary>
    [Fact]
    public async Task ApplyAsync_UpgradesLegacyApiLogsWithoutMcpColumns()
    {
        await using var database = await TestDatabase.CreateAsync();

        // 模拟老库：删掉两个 MCP 列（索引已不建在新增列上，因此可删）。
        await using (var setupContext = database.CreateContext())
        {
            await setupContext.Database.ExecuteSqlRawAsync("ALTER TABLE [ApiLogs] DROP COLUMN [McpTool];");
            await setupContext.Database.ExecuteSqlRawAsync("ALTER TABLE [ApiLogs] DROP COLUMN [McpMethod];");
            await setupContext.Database.ExecuteSqlRawAsync(
                "INSERT INTO [ApiLogs] ([RequestedAtUtc],[RequestedAtUnixMs],[Method],[Path],[StatusCode],[DurationMs],[Succeeded]) "
                + "VALUES ('2026-01-01T00:00:00Z',1,'GET','/api/x',200,1,1);");
        }

        // 重启路径：必须成功，并自动补齐缺失列。
        await using (var context = database.CreateContext())
        {
            await MigrationRunner.ApplyAsync(context.Database.GetDbConnection(), database.MigrationsRoot);
        }

        await using var verified = database.CreateContext();
        var columns = await verified.Database
            .SqlQueryRaw<string>("SELECT [name] AS [Value] FROM pragma_table_info('ApiLogs')")
            .ToListAsync();
        Assert.Contains("McpMethod", columns);
        Assert.Contains("McpTool", columns);
        Assert.Equal(1, await verified.ApiLogs.CountAsync());
    }
}
