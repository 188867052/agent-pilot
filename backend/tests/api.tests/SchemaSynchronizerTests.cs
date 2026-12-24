using AgentPilot.Api.Data;
using Microsoft.Data.Sqlite;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>
/// 声明式 schema 对齐的覆盖：补列、建索引、删索引、sqlite_autoindex 不动、幂等、真实脚本零漂移。
/// </summary>
public sealed class SchemaSynchronizerTests
{
    private const string BaseTable = """
        CREATE TABLE IF NOT EXISTS [Probe] (
            [Id] INTEGER NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY AUTOINCREMENT,
            [Name] TEXT NOT NULL
        );
        """;

    [Fact]
    public async Task SynchronizeAsync_AddsMissingColumnAndIndex()
    {
        await using var probe = await SchemaProbe.CreateAsync(BaseTable);
        await probe.WriteScriptAsync("""
            CREATE TABLE IF NOT EXISTS [Probe] (
                [Id] INTEGER NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY AUTOINCREMENT,
                [Name] TEXT NOT NULL,
                [Note] TEXT NULL
            );
            CREATE INDEX IF NOT EXISTS [IX_Probe_Name] ON [Probe] ([Name]);
            """);

        var applied = await probe.SynchronizeAsync();

        Assert.Equal(2, applied); // 补 1 列 + 建 1 索引
        Assert.True(await probe.HasColumnAsync("Note"));
        Assert.True(await probe.HasIndexAsync("IX_Probe_Name"));

        // 再跑一次不应产生任何 DDL。
        Assert.Equal(0, await probe.SynchronizeAsync());
    }

    [Fact]
    public async Task SynchronizeAsync_DropsIndexRemovedFromScript()
    {
        await using var probe = await SchemaProbe.CreateAsync("""
            CREATE TABLE IF NOT EXISTS [Probe] (
                [Id] INTEGER NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY AUTOINCREMENT,
                [Name] TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS [IX_Probe_Name] ON [Probe] ([Name]);
            CREATE INDEX IF NOT EXISTS [IX_Probe_Id_Name] ON [Probe] ([Id], [Name]);
            """);

        await probe.WriteScriptAsync("""
            CREATE TABLE IF NOT EXISTS [Probe] (
                [Id] INTEGER NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY AUTOINCREMENT,
                [Name] TEXT NOT NULL
            );
            CREATE INDEX IF NOT EXISTS [IX_Probe_Name] ON [Probe] ([Name]);
            """);

        Assert.Equal(1, await probe.SynchronizeAsync());
        Assert.False(await probe.HasIndexAsync("IX_Probe_Id_Name"));
        Assert.True(await probe.HasIndexAsync("IX_Probe_Name"));
    }

    [Fact]
    public async Task SynchronizeAsync_LeavesSqliteAutoIndexesUntouched()
    {
        await using var probe = await SchemaProbe.CreateAsync("""
            CREATE TABLE IF NOT EXISTS [Probe] (
                [Id] INTEGER NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY AUTOINCREMENT,
                [Email] TEXT NOT NULL UNIQUE
            );
            """);

        Assert.Equal(0, await probe.SynchronizeAsync());
        Assert.True(await probe.HasAutoIndexAsync("Probe"));
    }

    [Fact]
    public async Task RealTableScripts_AreInSyncWithDatabase()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();

        var applied = await SchemaSynchronizer.SynchronizeAsync(
            context.Database.GetDbConnection(),
            database.MigrationsPath,
            (_, _, _, _, _, _) => Task.CompletedTask,
            "test",
            CancellationToken.None);

        Assert.Equal(0, applied);
    }

    private sealed class SchemaProbe : IAsyncDisposable
    {
        private readonly string _directory;
        private readonly string _tablesDirectory;

        private SchemaProbe(string directory, string databasePath, string tablesDirectory)
        {
            _directory = directory;
            DatabasePath = databasePath;
            _tablesDirectory = tablesDirectory;
        }

        public string DatabasePath { get; }

        public static async Task<SchemaProbe> CreateAsync(string script)
        {
            var directory = Path.Combine(Path.GetTempPath(), "jira-schema-tests", Guid.NewGuid().ToString("N"));
            var tablesDirectory = Path.Combine(directory, "Tables");
            Directory.CreateDirectory(tablesDirectory);
            var databasePath = Path.Combine(directory, "schema.db");

            var probe = new SchemaProbe(directory, databasePath, tablesDirectory);
            await using var connection = new SqliteConnection($"Data Source={databasePath}");
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = script;
            await command.ExecuteNonQueryAsync();
            return probe;
        }

        public Task WriteScriptAsync(string script) =>
            File.WriteAllTextAsync(Path.Combine(_tablesDirectory, "Probe.sql"), script);

        public async Task<int> SynchronizeAsync()
        {
            await using var connection = new SqliteConnection($"Data Source={DatabasePath}");
            await connection.OpenAsync();
            return await SchemaSynchronizer.SynchronizeAsync(
                connection,
                _tablesDirectory,
                (_, _, _, _, _, _) => Task.CompletedTask,
                "test",
                CancellationToken.None);
        }

        public Task<bool> HasColumnAsync(string column) =>
            CountAsync($"SELECT COUNT(*) FROM pragma_table_info('Probe') WHERE [name] = '{column}'");

        public Task<bool> HasIndexAsync(string index) =>
            CountAsync($"SELECT COUNT(*) FROM sqlite_master WHERE [type] = 'index' AND [name] = '{index}'");

        public Task<bool> HasAutoIndexAsync(string table) =>
            CountAsync($"SELECT COUNT(*) FROM sqlite_master WHERE [type] = 'index' AND [tbl_name] = '{table}' AND [name] LIKE 'sqlite_autoindex%'");

        private async Task<bool> CountAsync(string sql)
        {
            await using var connection = new SqliteConnection($"Data Source={DatabasePath}");
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = sql;
            var value = await command.ExecuteScalarAsync();
            return Convert.ToInt64(value) > 0;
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
                // 忽略临时目录清理失败。
            }

            return ValueTask.CompletedTask;
        }
    }
}
