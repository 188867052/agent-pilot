using System.Collections.Immutable;
using AgentPilot.Api.Data;
using AgentPilot.Api.Services;
using Microsoft.Data.SqlClient;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;
using Microsoft.Extensions.Logging.Abstractions;

namespace AgentPilot.Api.Tests;

public sealed class Ap346DatabaseObjectPerformanceTests
{
    [Fact]
    public void ResolveObjects_IdentifiesStoredProcedureAndViewsWithoutTables()
    {
        var objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase)
            .Add("dbo.spAp346Probe", "StoredProcedure")
            .Add("dbo.vwAp346Probe", "View")
            .Add("issues.Issues", "Table");

        using var command = new SqlCommand("""
            SELECT *
            FROM [dbo].[vwAp346Probe] v
            INNER JOIN issues.Issues i ON i.Id = v.Id;
            """);
        var resolved = DatabaseObjectExecutionCollector.ResolveObjects(command, objects);

        Assert.Equal(2, resolved.Count);
        var view = Assert.Single(resolved, item => item.ObjectType == "View");
        Assert.Equal("dbo.vwAp346Probe", view.ObjectName);
        var sql = Assert.Single(resolved, item => item.ObjectType == "Sql");
        Assert.StartsWith("SELECT * FROM [dbo].[vwAp346Probe] v", sql.ObjectName);
    }

    [Fact]
    public void ResolveObjects_RecognizesUnquotedViewName()
    {
        var objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase)
            .Add("dbo.vwAp346Probe", "View");
        using var command = new SqlCommand("SELECT * FROM dbo.vwAp346Probe;");
        var resolved = DatabaseObjectExecutionCollector.ResolveObjects(command, objects);
        Assert.Equal("dbo.vwAp346Probe", Assert.Single(resolved, item => item.ObjectType == "View").ObjectName);
    }

    [Fact]
    public void ResolveObjects_StoredProcedureCommandAndParametersAreRecordedWithSecretsRedacted()
    {
        var objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase);
        using var command = new SqlCommand("[dbo].[spAp346Probe]")
        {
            CommandType = System.Data.CommandType.StoredProcedure
        };
        command.Parameters.AddWithValue("@Id", 42);
        command.Parameters.AddWithValue("@Password", "do-not-store");

        var resolved = DatabaseObjectExecutionCollector.ResolveObjects(command, objects);
        var json = DatabaseObjectExecutionCollector.SerializeParameters(command);

        Assert.Equal("dbo.spAp346Probe", Assert.Single(resolved).ObjectName);
        Assert.Contains("42", json);
        Assert.Contains("[REDACTED]", json);
        Assert.DoesNotContain("do-not-store", json);
    }

    [Fact]
    public void ResolveObjects_RecordsInlineSelectAndDmlOnUserTablesAsSqlStatements()
    {
        var objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase);
        using var select = new SqlCommand("""
            SELECT [i].[Id], [i].[Title]
            FROM [dbo].[Issues] AS [i]
            WHERE [i].[ProjectId] = @p0 AND [i].[Title] LIKE @p1
            """);
        select.Parameters.AddWithValue("@p0", 7);
        var selectResolved = DatabaseObjectExecutionCollector.ResolveObjects(select, objects);
        var sql = Assert.Single(selectResolved);
        Assert.Equal("Sql", sql.ObjectType);
        Assert.Equal("SELECT [i].[Id], [i].[Title] FROM [dbo].[Issues] AS [i] WHERE [i].[ProjectId] = @p0 AND [i].[Title] LIKE @p1", sql.ObjectName);

        using var insert = new SqlCommand("INSERT INTO [dbo].[Issues] ([Title]) VALUES (N'hello 2026');");
        var insertSql = Assert.Single(DatabaseObjectExecutionCollector.ResolveObjects(insert, objects));
        Assert.Equal("Sql", insertSql.ObjectType);
        Assert.Equal("INSERT INTO [dbo].[Issues] ([Title]) VALUES ('?');", insertSql.ObjectName);

        using var update = new SqlCommand("UPDATE [dbo].[Issues] SET [Title] = @p0 WHERE [Id] = @p1");
        Assert.Equal("Sql", Assert.Single(DatabaseObjectExecutionCollector.ResolveObjects(update, objects)).ObjectType);

        using var delete = new SqlCommand("DELETE FROM [dbo].[Comments] WHERE [Id] = 12");
        Assert.Equal("Sql", Assert.Single(DatabaseObjectExecutionCollector.ResolveObjects(delete, objects)).ObjectType);
    }

    [Fact]
    public void ResolveObjects_RecognizesDatabaseFunctionsAndFallsBackToSqlStatement()
    {
        var objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase)
            .Add("dbo.fnAp346Probe", "Function");
        using var command = new SqlCommand("SELECT dbo.fnAp346Probe([i].[Id]) AS Value FROM [dbo].[Issues] AS [i]");
        var resolved = DatabaseObjectExecutionCollector.ResolveObjects(command, objects);
        var function = Assert.Single(resolved, item => item.ObjectType == "Function");
        Assert.Equal("dbo.fnAp346Probe", function.ObjectName);
        Assert.Contains(resolved, item => item.ObjectType == "Sql");
    }

    [Fact]
    public void ResolveObjects_IgnoresSystemStatementsSelfInsertsAndDdl()
    {
        var objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase)
            .Add("dbo.vwAp346Probe", "View");
        using var metadata = new SqlCommand("SELECT [type], QUOTENAME(SCHEMA_NAME([schema_id])) FROM [sys].[objects] WHERE [type] IN (N'P', N'V')");
        Assert.Empty(DatabaseObjectExecutionCollector.ResolveObjects(metadata, objects));

        using var selfInsert = new SqlCommand("INSERT INTO [system].[DatabaseObjectExecutionLogs] ([ObjectName]) VALUES (@p0)");
        Assert.Empty(DatabaseObjectExecutionCollector.ResolveObjects(selfInsert, objects));

        using var selfPrune = new SqlCommand("DELETE TOP (5000) FROM [system].[DatabaseObjectExecutionLogs] WHERE [ExecutedAtUnixMs] < @p0");
        Assert.Empty(DatabaseObjectExecutionCollector.ResolveObjects(selfPrune, objects));

        using var scalar = new SqlCommand("SELECT 1");
        Assert.Empty(DatabaseObjectExecutionCollector.ResolveObjects(scalar, objects));

        using var ddl = new SqlCommand("CREATE OR ALTER PROCEDURE [dbo].[spAp346Probe] AS SELECT 1;");
        Assert.Empty(DatabaseObjectExecutionCollector.ResolveObjects(ddl, objects));
    }

    [Fact]
    public void FingerprintSql_NormalizesLiteralsCommentsAndWhitespaceAndBoundsLength()
    {
        var fingerprint = DatabaseObjectExecutionCollector.FingerprintSql("""
            /* 注释 */
            SELECT  [Id] FROM [dbo].[Issues]
            -- 行注释
            WHERE [Title] = N'it''s a test' AND [Number] = 123   AND [Rate] = 1.5
            """);
        Assert.Equal("SELECT [Id] FROM [dbo].[Issues] WHERE [Title] = '?' AND [Number] = ? AND [Rate] = ?", fingerprint);
        Assert.DoesNotContain("注释", fingerprint);

        var longSql = "SELECT " + string.Join(", ", Enumerable.Range(0, 80).Select(index => $"[c{index}]"));
        var bounded = DatabaseObjectExecutionCollector.FingerprintSql(longSql);
        Assert.True(bounded.Length <= DatabaseObjectExecutionCollector.SqlFingerprintMaxLength, $"长度 {bounded.Length}");
        Assert.Contains(" … #", bounded);
        Assert.Equal(bounded, DatabaseObjectExecutionCollector.FingerprintSql(longSql));
        Assert.NotEqual(bounded, DatabaseObjectExecutionCollector.FingerprintSql(longSql + " , [extra]"));
    }

    [Fact]
    public async Task SqlPerformanceService_AggregatesObjectsWithoutExposingParameters()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var setup = database.CreateContext();
        var now = DateTimeOffset.UtcNow;
        foreach (var duration in new long[] { 100, 200, 300, 400 })
        {
            setup.DatabaseObjectExecutionLogs.Add(new AgentPilot.Api.Models.DatabaseObjectExecutionLog
            {
                ExecutedAtUtc = now, ExecutedAtUnixMs = now.ToUnixTimeMilliseconds(),
                ObjectType = "StoredProcedure", ObjectName = "dbo.spAp346StatsProbe",
                DurationMs = duration, Succeeded = duration != 400, Operation = "SELECT",
                ParametersJson = "{\"Password\":\"do-not-expose\"}"
            });
        }
        setup.DatabaseObjectExecutionLogs.Add(new AgentPilot.Api.Models.DatabaseObjectExecutionLog
        {
            ExecutedAtUtc = now, ExecutedAtUnixMs = now.ToUnixTimeMilliseconds(),
            ObjectType = "Sql", ObjectName = "SELECT [i].[Id] FROM [dbo].[Issues] AS [i]",
            DurationMs = 40, Succeeded = true, Operation = "ExecuteReader",
            ParametersJson = "[]"
        });
        await setup.SaveChangesAsync();

        await using var context = database.CreateContext();
        var service = new SqlPerformanceService(context);
        var result = await service.GetAsync("24h", "spAp346StatsProbe", "p95", "desc", 1, 10, CancellationToken.None);

        Assert.Equal(4, result.Summary.TotalExecutions);
        Assert.Equal(1, result.Summary.FailedExecutions);
        Assert.Equal(250, result.Summary.AverageMs);
        Assert.Equal(200, result.Summary.P50Ms);
        Assert.Equal(400, result.Summary.P95Ms);
        Assert.Equal(400, result.Summary.MaxMs);
        var item = Assert.Single(result.Objects);
        Assert.Equal("dbo.spAp346StatsProbe", item.ObjectName);
        Assert.Equal(4, Assert.Single(result.Objects).Executions);
        Assert.DoesNotContain("do-not-expose", System.Text.Json.JsonSerializer.Serialize(result));
        Assert.DoesNotContain("ParametersJson", System.Text.Json.JsonSerializer.Serialize(result));

        var all = await service.GetAsync("24h", string.Empty, "p95", "desc", 1, 10, CancellationToken.None);
        Assert.Equal(5, all.Summary.TotalExecutions);
        Assert.Contains(all.Objects, row => row.ObjectType == "Sql" && row.ObjectName == "SELECT [i].[Id] FROM [dbo].[Issues] AS [i]");
        Assert.Contains(all.SlowExecutions, row => row.ObjectType == "Sql");
    }

    [Fact]
    public async Task Collector_WritesProcedureViewAndAllSqlSamplesToDedicatedTable()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using (var setup = database.CreateContext())
        {
            await setup.Database.ExecuteSqlRawAsync("""
                CREATE OR ALTER PROCEDURE [dbo].[spAp346Probe]
                    @Id INT,
                    @Password NVARCHAR(100)
                AS
                BEGIN
                    SET NOCOUNT ON;
                    SELECT @Id;
                END;
                """);
            await setup.Database.ExecuteSqlRawAsync("""
                CREATE OR ALTER VIEW [dbo].[vwAp346Probe] AS SELECT 42 AS Id;
                """);
        }

        var configuration = new ConfigurationBuilder()
            .AddInMemoryCollection(new Dictionary<string, string?>
            {
                ["ConnectionStrings:Default"] = database.ConnectionString
            })
            .Build();
        var services = new ServiceCollection();
        services.AddLogging();
        services.AddDbContext<AppDbContext>(options => options.UseSqlServer(database.ConnectionString));
        services.AddSingleton<DatabaseObjectExecutionLogWriter>();
        await using var provider = services.BuildServiceProvider();
        var writer = provider.GetRequiredService<DatabaseObjectExecutionLogWriter>();
        await writer.StartAsync(CancellationToken.None);
        var collector = new DatabaseObjectExecutionCollector(
            configuration,
            writer,
            NullLogger<DatabaseObjectExecutionCollector>.Instance);
        await collector.StartAsync(CancellationToken.None);
        await collector.RefreshMetadataAsync();

        try
        {
            await using var connection = new SqlConnection(database.ConnectionString);
            await connection.OpenAsync();
            using var procedure = new SqlCommand("dbo.spAp346Probe", connection)
            {
                CommandType = System.Data.CommandType.StoredProcedure
            };
            procedure.Parameters.AddWithValue("@Id", 42);
            procedure.Parameters.AddWithValue("@Password", "do-not-store");
            await procedure.ExecuteScalarAsync();

            using var view = new SqlCommand("SELECT * FROM dbo.vwAp346Probe;", connection);
            await view.ExecuteScalarAsync();

            using var inline = new SqlCommand("SELECT [Name] FROM [sys].[databases] WHERE [name] = db_name()", connection);
            await inline.ExecuteScalarAsync();

            using var dml = new SqlCommand("UPDATE [dbo].[Issues] SET [Title] = [Title] WHERE 1 = 0", connection);
            await dml.ExecuteNonQueryAsync();

            List<Models.DatabaseObjectExecutionLog> rows = [];
            for (var attempt = 0; attempt < 100; attempt++)
            {
                await Task.Delay(50);
                await using var context = database.CreateContext();
                rows = await context.DatabaseObjectExecutionLogs.AsNoTracking().ToListAsync();
                if (rows.Any(row => row.ObjectType == "Sql" && row.ObjectName.StartsWith("UPDATE [dbo].[Issues]"))) break;
            }

            var procedureRow = Assert.Single(rows, row => row.ObjectName == "dbo.spAp346Probe");
            Assert.Equal("StoredProcedure", procedureRow.ObjectType);
            Assert.True(procedureRow.Succeeded);
            Assert.Contains("42", procedureRow.ParametersJson);
            Assert.Contains("[REDACTED]", procedureRow.ParametersJson);
            Assert.DoesNotContain("do-not-store", procedureRow.ParametersJson);

            var viewRow = Assert.Single(rows, row => row.ObjectName == "dbo.vwAp346Probe");
            Assert.Equal("View", viewRow.ObjectType);
            Assert.True(viewRow.Succeeded);

            var viewSqlRow = Assert.Single(rows, row => row.ObjectType == "Sql" && row.ObjectName == "SELECT * FROM dbo.vwAp346Probe;");
            Assert.True(viewSqlRow.Succeeded);

            var updateSqlRow = Assert.Single(rows, row => row.ObjectType == "Sql" && row.ObjectName == "UPDATE [dbo].[Issues] SET [Title] = [Title] WHERE ? = ?");
            Assert.True(updateSqlRow.Succeeded);

            Assert.DoesNotContain(rows, row => row.ObjectName.Contains("sys.databases", StringComparison.OrdinalIgnoreCase));
            Assert.DoesNotContain(rows, row => row.ObjectName.Contains("DatabaseObjectExecutionLogs", StringComparison.OrdinalIgnoreCase));
        }
        finally
        {
            await collector.StopAsync(CancellationToken.None);
            collector.Dispose();
            await writer.StopAsync(CancellationToken.None);
        }
    }
}
