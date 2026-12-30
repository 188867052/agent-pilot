using System.Data.Common;
using System.Text.RegularExpressions;
using SharedKit.Data;

namespace AgentPilot.Api.Data;

/// <summary>
/// Agent Pilot 迁移入口：表脚本保持纯 CREATE，存量库只执行缺失表，后续结构变更走 once 脚本。
/// SharedKit 的通用 MigrationRunner 每次启动都会重跑 Tables；这里在临时迁移副本中把已存在表
/// 替换为等价的注释化基线脚本，避免纯 CREATE 在存量库重复建表，同时不污染仓库中的正式脚本。
/// </summary>
public static class MigrationRunner
{
    private static readonly Regex CreateTablePattern = new(
        @"\bCREATE\s+TABLE\s+(?:\[(?<schema>[^\]]+)\]\.)?\[(?<table>[^\]]+)\]",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static async Task ApplyAsync(
        DbConnection connection,
        string migrationsRoot,
        string? releaseRef = null,
        CancellationToken cancellationToken = default)
    {
        var temporaryRoot = Path.Combine(Path.GetTempPath(), "agent-pilot-migrations", Guid.NewGuid().ToString("N"));
        var closeConnection = connection.State != System.Data.ConnectionState.Open;
        Directory.CreateDirectory(temporaryRoot);
        try
        {
            if (closeConnection) await connection.OpenAsync(cancellationToken);
            CopyDirectory(migrationsRoot, temporaryRoot);
            var tablesDirectory = Path.Combine(temporaryRoot, "Tables");
            foreach (var file in Directory.EnumerateFiles(tablesDirectory, "*.sql"))
            {
                var fileName = Path.GetFileName(file);
                if (fileName is "__MigrationLogs.sql" or "__Schemas.sql") continue;
                var sql = await File.ReadAllTextAsync(file, cancellationToken);
                var match = CreateTablePattern.Match(sql);
                if (!match.Success) continue;

                var schema = match.Groups["schema"].Success ? match.Groups["schema"].Value : "dbo";
                var table = match.Groups["table"].Value;
                if (!await TableExistsAsync(connection, schema, table, cancellationToken)) continue;

                var baselineLines = new List<string>
                {
                    $"-- AP-341 baseline: [{schema}].[{table}] already exists; original script retained below."
                };
                baselineLines.AddRange(sql.Split('\n').Select(line => "-- " + line.TrimEnd('\r')));
                baselineLines.Add("SELECT 1;");
                await File.WriteAllTextAsync(file, string.Join(Environment.NewLine, baselineLines), cancellationToken);
            }

            await SharedKit.Data.MigrationRunner.ApplyAsync(
                connection,
                temporaryRoot,
                new MigrationOptions { ReleaseRef = releaseRef },
                cancellationToken);
        }
        finally
        {
            if (closeConnection && connection.State == System.Data.ConnectionState.Open)
                await connection.CloseAsync();
            if (Directory.Exists(temporaryRoot)) Directory.Delete(temporaryRoot, recursive: true);
        }
    }

    private static async Task<bool> TableExistsAsync(
        DbConnection connection, string schema, string table, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT CASE WHEN OBJECT_ID(@Name, N'U') IS NULL THEN 0 ELSE 1 END;";
        var parameter = command.CreateParameter();
        parameter.ParameterName = "@Name";
        parameter.Value = $"[{schema}].[{table}]";
        command.Parameters.Add(parameter);
        return Convert.ToInt32(await command.ExecuteScalarAsync(cancellationToken)) == 1;
    }

    private static void CopyDirectory(string source, string target)
    {
        Directory.CreateDirectory(target);
        foreach (var directory in Directory.EnumerateDirectories(source))
            CopyDirectory(directory, Path.Combine(target, Path.GetFileName(directory)));
        foreach (var file in Directory.EnumerateFiles(source))
            File.Copy(file, Path.Combine(target, Path.GetFileName(file)), overwrite: true);
    }
}
