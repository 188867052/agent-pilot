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

        var view = Assert.Single(resolved);
        Assert.Equal("View", view.ObjectType);
        Assert.Equal("dbo.vwAp346Probe", view.ObjectName);
    }

    [Fact]
    public void ResolveObjects_RecognizesUnquotedViewName()
    {
        var objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase)
            .Add("dbo.vwAp346Probe", "View");
        using var command = new SqlCommand("SELECT * FROM dbo.vwAp346Probe;");
        var resolved = DatabaseObjectExecutionCollector.ResolveObjects(command, objects);
        Assert.Equal("dbo.vwAp346Probe", Assert.Single(resolved).ObjectName);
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
    }

    [Fact]
    public async Task Collector_WritesProcedureAndViewSamplesToDedicatedTable()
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

            List<Models.DatabaseObjectExecutionLog> rows = [];
            for (var attempt = 0; attempt < 100 && rows.Count < 2; attempt++)
            {
                await Task.Delay(50);
                await using var context = database.CreateContext();
                rows = await context.DatabaseObjectExecutionLogs.AsNoTracking().ToListAsync();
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
        }
        finally
        {
            await collector.StopAsync(CancellationToken.None);
            collector.Dispose();
            await writer.StopAsync(CancellationToken.None);
        }
    }
}
