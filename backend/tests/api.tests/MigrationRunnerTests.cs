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
}
