using AgentPilot.Api.Data;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Tests;

/// <summary>
/// 声明式 schema 对齐的覆盖：补列、建索引、删索引、约束索引不动、幂等、真实脚本零漂移。
/// </summary>
public sealed class SchemaSynchronizerTests
{
    private const string MasterConnectionString =
        "Server=localhost;Database=master;Trusted_Connection=True;TrustServerCertificate=True";

    private const string BaseTable = """
        IF OBJECT_ID(N'[dbo].[Probe]', N'U') IS NULL
        CREATE TABLE [dbo].[Probe] (
            [Id] INT NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY,
            [Name] NVARCHAR(100) NOT NULL
        );
        """;

    [Fact]
    public void ParseModuleTableScripts_UsesScriptDom_HandlesMultilineColumnAndWarnings()
    {
        var sql = """
            IF OBJECT_ID(N'[issues].[Issues]', N'U') IS NULL
            CREATE TABLE [issues].[Issues] (
                [Id] INT NOT NULL IDENTITY(1,1) CONSTRAINT [PK_Issues] PRIMARY KEY,
                [Title] NVARCHAR(255) NOT NULL,
                [Note] NVARCHAR(MAX) NULL
                    CONSTRAINT [DF_Issues_Note] DEFAULT (N'')
            );
            """;
        var tables = SchemaSynchronizer.ParseModuleTableScripts(sql, "Issues.sql");
        var table = Assert.Single(tables);
        Assert.Equal("issues", table.Schema);
        Assert.Equal("Issues", table.Table);
        Assert.Equal(3, table.Columns.Count);
        Assert.Equal("Id", table.Columns[0].Name);
        Assert.Contains("IDENTITY(1,1)", table.Columns[0].Definition);
        Assert.Equal("Title", table.Columns[1].Name);
        Assert.Equal("Note", table.Columns[2].Name);
        Assert.Contains("DEFAULT (N'')", table.Columns[2].Definition);

        // 语法错误不抛异常，也不静默产生半截列定义。
        Assert.Empty(SchemaSynchronizer.ParseModuleTableScripts("CREATE TABLE [issues].[Broken] (", "Broken.sql"));
    }

    [Fact]
    public void RealTableScripts_ParseEveryModuleColumnWithoutSilentLoss()
    {
        var tablesDirectory = Path.Combine(TestDatabase.ResolveMigrationsPath(), "Tables");
        var scripts = Directory.GetFiles(tablesDirectory, "*.sql");
        Assert.NotEmpty(scripts);

        var tableCount = 0;
        var columnCount = 0;
        foreach (var file in scripts)
        {
            var name = Path.GetFileName(file);
            if (name.StartsWith("__", StringComparison.Ordinal)) continue; // __Schemas.sql 仅建 schema
            var sql = File.ReadAllText(file);
            var tables = SchemaSynchronizer.ParseModuleTableScripts(sql, name);
            Assert.NotEmpty(tables);
            foreach (var table in tables)
            {
                Assert.NotEmpty(table.Columns);
                Assert.All(table.Columns, column => Assert.False(string.IsNullOrWhiteSpace(column.Definition)));
                tableCount++;
                columnCount += table.Columns.Count;
            }
        }
        // 基线：所有表脚本的 CREATE TABLE 与列定义数稳步增长，不允许解析退化为空。
        // AP-384：新增 AgentRolePrompts 角色默认提示词表（29→30）。
        Assert.Equal(30, tableCount);
        Assert.True(columnCount >= 255, $"仅解析到 {columnCount} 列");
    }

    /// <summary>
    /// AP-384 返工（管理员评论 3341）：Tables 目录业务 DDL 只能是纯 CREATE TABLE / CREATE INDEX，
    /// 不允许「判断对象是否存在」的条件语句或 ALTER TABLE 补列；存量库列对齐由 SchemaSynchronizer 负责。
    /// __MigrationLogs.sql / __Schemas.sql 为历史引导脚本，不在本约束范围内。
    /// </summary>
    [Fact]
    public void TableScripts_OnlyContainCreateTableAndIndex()
    {
        var tablesDirectory = Path.Combine(TestDatabase.ResolveMigrationsPath(), "Tables");
        var scripts = Directory.GetFiles(tablesDirectory, "*.sql")
            .Where(path => !Path.GetFileName(path).StartsWith("__", StringComparison.Ordinal))
            .OrderBy(path => path, StringComparer.Ordinal)
            .ToList();
        Assert.NotEmpty(scripts);

        foreach (var path in scripts)
        {
            var sql = File.ReadAllText(path);
            var statements = sql.Split(';', StringSplitOptions.RemoveEmptyEntries)
                .Select(part => string.Join(" ", part.Split('\n')
                    .Where(line => !line.TrimStart().StartsWith("--", StringComparison.Ordinal))
                    .Select(line => line.Trim())))
                .Where(part => part.Length > 0)
                .ToList();
            foreach (var statement in statements)
            {
                var trimmedStatement = statement.TrimStart();
                if (trimmedStatement.Length == 0) continue;
                Assert.True(
                    trimmedStatement.StartsWith("CREATE TABLE ", StringComparison.OrdinalIgnoreCase)
                    || trimmedStatement.StartsWith("CREATE UNIQUE INDEX ", StringComparison.OrdinalIgnoreCase)
                    || trimmedStatement.StartsWith("CREATE INDEX ", StringComparison.OrdinalIgnoreCase),
                    $"{Path.GetFileName(path)} 含非纯 CREATE 语句：{trimmedStatement[..Math.Min(120, trimmedStatement.Length)]}");
            }
            Assert.DoesNotContain("IF ", sql, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("COL_LENGTH", sql, StringComparison.OrdinalIgnoreCase);
            Assert.DoesNotContain("ALTER TABLE", sql, StringComparison.OrdinalIgnoreCase);
        }

        var agents = File.ReadAllText(Path.Combine(tablesDirectory, "Agents.sql"));
        Assert.Contains("[DisplayName] NVARCHAR(120) NULL", agents);
        Assert.Contains("[Prompt] NVARCHAR(MAX) NULL", agents);
        Assert.Contains("[SourceAgentId] BIGINT NULL", agents);
    }

    [Fact]
    public async Task SynchronizeAsync_AddsMissingColumnAndIndex()
    {
        await using var probe = await SchemaProbe.CreateAsync(BaseTable);
        await probe.WriteScriptAsync("""
            IF OBJECT_ID(N'[dbo].[Probe]', N'U') IS NULL
            CREATE TABLE [dbo].[Probe] (
                [Id] INT NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY,
                [Name] NVARCHAR(100) NOT NULL,
                [Note] NVARCHAR(100) NULL
            );
            CREATE INDEX [IX_Probe_Name] ON [dbo].[Probe] ([Name]);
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
            IF OBJECT_ID(N'[dbo].[Probe]', N'U') IS NULL
            CREATE TABLE [dbo].[Probe] (
                [Id] INT NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY,
                [Name] NVARCHAR(100) NOT NULL
            );
            CREATE INDEX [IX_Probe_Name] ON [dbo].[Probe] ([Name]);
            CREATE INDEX [IX_Probe_Id_Name] ON [dbo].[Probe] ([Id], [Name]);
            """);

        await probe.WriteScriptAsync("""
            IF OBJECT_ID(N'[dbo].[Probe]', N'U') IS NULL
            CREATE TABLE [dbo].[Probe] (
                [Id] INT NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY,
                [Name] NVARCHAR(100) NOT NULL
            );
            CREATE INDEX [IX_Probe_Name] ON [dbo].[Probe] ([Name]);
            """);

        Assert.Equal(1, await probe.SynchronizeAsync());
        Assert.False(await probe.HasIndexAsync("IX_Probe_Id_Name"));
        Assert.True(await probe.HasIndexAsync("IX_Probe_Name"));
    }

    [Fact]
    public async Task SynchronizeAsync_LeavesConstraintIndexesUntouched()
    {
        await using var probe = await SchemaProbe.CreateAsync("""
            IF OBJECT_ID(N'[dbo].[Probe]', N'U') IS NULL
            CREATE TABLE [dbo].[Probe] (
                [Id] INT NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY,
                [Email] NVARCHAR(100) NOT NULL CONSTRAINT [UQ_Probe_Email] UNIQUE
            );
            """);

        Assert.Equal(0, await probe.SynchronizeAsync());
        Assert.True(await probe.HasConstraintIndexAsync("Probe", "UQ_Probe_Email"));
    }

    [Fact]
    public async Task SynchronizeAsync_AddsMissingColumnToModuleSchemaTable()
    {
        await using var probe = await SchemaProbe.CreateAsync("""
            IF SCHEMA_ID(N'system') IS NULL EXEC('CREATE SCHEMA [system]');
            CREATE TABLE [system].[Probe] (
                [Id] INT NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY,
                [Name] NVARCHAR(100) NOT NULL
            );
            """, "system");
        await probe.WriteScriptAsync("""
            CREATE TABLE [system].[Probe] (
                [Id] INT NOT NULL CONSTRAINT [PK_Probe] PRIMARY KEY,
                [Name] NVARCHAR(100) NOT NULL,
                [OccurrenceCount] INT NOT NULL CONSTRAINT [DF_Probe_OccurrenceCount] DEFAULT (1)
            );
            CREATE INDEX [IX_Probe_Name] ON [system].[Probe] ([Name]);
            """);

        // AP-347 / AP-355：模块 schema 只补缺失列，不触碰已有索引（幂等）。
        Assert.Equal(1, await probe.SynchronizeAsync());
        Assert.True(await probe.HasColumnAsync("OccurrenceCount"));
        Assert.False(await probe.HasIndexAsync("IX_Probe_Name"));
        Assert.Equal(0, await probe.SynchronizeAsync());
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
        private readonly string _databaseName;
        private readonly string _schema;

        private SchemaProbe(string directory, string databaseName, string tablesDirectory, string schema)
        {
            _directory = directory;
            _databaseName = databaseName;
            _tablesDirectory = tablesDirectory;
            _schema = schema;
        }

        private string ConnectionString =>
            $"Server=localhost;Database={_databaseName};Trusted_Connection=True;TrustServerCertificate=True";

        public static async Task<SchemaProbe> CreateAsync(string script, string schema = "dbo")
        {
            var directory = Path.Combine(Path.GetTempPath(), "jira-schema-tests", Guid.NewGuid().ToString("N"));
            var tablesDirectory = Path.Combine(directory, "Tables");
            Directory.CreateDirectory(tablesDirectory);
            var databaseName = "jira_schema_" + Guid.NewGuid().ToString("N");

            await using (var master = new SqlConnection(MasterConnectionString))
            {
                await master.OpenAsync();
                await using var command = master.CreateCommand();
                command.CommandText = $"CREATE DATABASE [{databaseName}];";
                await command.ExecuteNonQueryAsync();
            }

            var probe = new SchemaProbe(directory, databaseName, tablesDirectory, schema);
            try
            {
                await using var connection = new SqlConnection(probe.ConnectionString);
                await connection.OpenAsync();
                await using var command = connection.CreateCommand();
                command.CommandText = script;
                await command.ExecuteNonQueryAsync();
                return probe;
            }
            catch
            {
                await probe.DisposeAsync();
                throw;
            }
        }

        public Task WriteScriptAsync(string script) =>
            File.WriteAllTextAsync(Path.Combine(_tablesDirectory, "Probe.sql"), script);

        public async Task<int> SynchronizeAsync()
        {
            await using var connection = new SqlConnection(ConnectionString);
            await connection.OpenAsync();
            return await SchemaSynchronizer.SynchronizeAsync(
                connection,
                _tablesDirectory,
                (_, _, _, _, _, _) => Task.CompletedTask,
                "test",
                CancellationToken.None);
        }

        public Task<bool> HasColumnAsync(string column) =>
            CountAsync($"SELECT COUNT(*) FROM sys.columns WHERE [object_id] = OBJECT_ID(N'[{_schema}].[Probe]') AND [name] = N'{column}'");

        public Task<bool> HasIndexAsync(string index) =>
            CountAsync($"SELECT COUNT(*) FROM sys.indexes WHERE [object_id] = OBJECT_ID(N'[{_schema}].[Probe]') AND [name] = N'{index}'");

        public Task<bool> HasConstraintIndexAsync(string table, string constraint) =>
            CountAsync($"SELECT COUNT(*) FROM sys.indexes WHERE [object_id] = OBJECT_ID(N'[dbo].[{table}]') AND [name] = N'{constraint}' AND [is_unique_constraint] = 1");

        private async Task<bool> CountAsync(string sql)
        {
            await using var connection = new SqlConnection(ConnectionString);
            await connection.OpenAsync();
            await using var command = connection.CreateCommand();
            command.CommandText = sql;
            var value = await command.ExecuteScalarAsync();
            return Convert.ToInt64(value) > 0;
        }

        public async ValueTask DisposeAsync()
        {
            await using (var master = new SqlConnection(MasterConnectionString))
            {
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
            try
            {
                if (Directory.Exists(_directory))
                    Directory.Delete(_directory, recursive: true);
            }
            catch (IOException)
            {
                // 忽略临时目录清理失败。
            }
        }
    }
}
