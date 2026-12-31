using System.Data.Common;
using System.Globalization;
using System.Text.RegularExpressions;

namespace AgentPilot.Api.Data;

/// <summary>
/// AP-251 / AP-347：声明式 schema 对齐。
/// - dbo 表脚本沿用公共组件库 <c>SharedKit.Data.SchemaSynchronizer</c>（支持补列、索引增删/重建）。
/// - AP-270 按模块拆 schema 后，表脚本统一写成 <c>[schema].[表名]</c>；共享实现只识别 dbo，
///   这里对带 schema 的表脚本追加「只补缺失列」的对齐：以 Migrations/Tables/*.sql 为唯一来源，
///   存量库启动时按列定义幂等补齐新增列，不自动删除或重建索引（INCLUDE / 过滤索引需按原有 DDL 保留）。
/// </summary>
public static class SchemaSynchronizer
{
    private static readonly Regex CreateTablePattern = new(
        @"CREATE\s+TABLE\s+\[(?<schema>[^\]]+)\]\.\[(?<table>[^\]]+)\]\s*\((?<body>.*?)\)\s*;",
        RegexOptions.IgnoreCase | RegexOptions.Singleline | RegexOptions.Compiled);

    private static readonly Regex ColumnLinePattern = new(
        @"^\s*\[(?<name>[^\]]+)\]\s+(?<definition>.+?)\s*,?\s*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    public static async Task<int> SynchronizeAsync(
        DbConnection connection,
        string tablesDirectory,
        Func<DbConnection, string, string, string, string, CancellationToken, Task> writeLog,
        string batchId,
        CancellationToken cancellationToken)
    {
        // 兼容调用方传入 Migrations 根目录或 Tables 子目录。
        var scriptDirectory = Path.Combine(tablesDirectory, "Tables");
        if (!Directory.Exists(scriptDirectory)) scriptDirectory = tablesDirectory;

        var closeConnection = connection.State != System.Data.ConnectionState.Open;
        if (closeConnection) await connection.OpenAsync(cancellationToken);
        try
        {
            var applied = await SynchronizeModuleSchemaColumnsAsync(
                connection, scriptDirectory, writeLog, batchId, cancellationToken);
            applied += await SynchronizeDboAsync(connection, scriptDirectory, writeLog, batchId, cancellationToken);
            return applied;
        }
        finally
        {
            if (closeConnection) await connection.CloseAsync();
        }
    }

    /// <summary>dbo 表继续走 SharedKit 实现（解析只识别无 schema 的 [表名]）。</summary>
    private static async Task<int> SynchronizeDboAsync(
        DbConnection connection,
        string tablesDirectory,
        Func<DbConnection, string, string, string, string, CancellationToken, Task> writeLog,
        string batchId,
        CancellationToken cancellationToken)
    {
        var normalizedDirectory = CopyWithoutDboQualifier(tablesDirectory);
        try
        {
            return await SharedKit.Data.SchemaSynchronizer.SynchronizeAsync(
                connection, normalizedDirectory, writeLog, batchId, cancellationToken);
        }
        finally
        {
            try { Directory.Delete(normalizedDirectory, recursive: true); }
            catch (IOException) { /* 临时目录清理失败不影响启动 */ }
        }
    }

    /// <summary>对 [schema].[表] 脚本按声明补齐存量库缺失列，幂等且不触碰已有索引。</summary>
    private static async Task<int> SynchronizeModuleSchemaColumnsAsync(
        DbConnection connection,
        string tablesDirectory,
        Func<DbConnection, string, string, string, string, CancellationToken, Task> writeLog,
        string batchId,
        CancellationToken cancellationToken)
    {
        var applied = 0;
        foreach (var file in Directory.GetFiles(tablesDirectory, "*.sql").OrderBy(x => x, StringComparer.Ordinal))
        {
            var sql = await File.ReadAllTextAsync(file, cancellationToken);
            var match = CreateTablePattern.Match(sql);
            if (!match.Success) continue;

            var schema = match.Groups["schema"].Value;
            if (string.Equals(schema, "dbo", StringComparison.OrdinalIgnoreCase)) continue;
            var table = match.Groups["table"].Value;
            var qualified = $"[{schema}].[{table}]";

            var exists = await ExecuteScalarAsync(connection,
                "SELECT CASE WHEN OBJECT_ID(@FullName, N'U') IS NULL THEN 0 ELSE 1 END;",
                ("@FullName", (object)qualified), cancellationToken);
            if (Convert.ToInt64(exists, CultureInfo.InvariantCulture) == 0) continue;

            foreach (var column in ParseColumns(match.Groups["body"].Value))
            {
                var hasColumn = await ExecuteScalarAsync(connection,
                    "SELECT CASE WHEN COL_LENGTH(@FullName, @Column) IS NULL THEN 0 ELSE 1 END;",
                    new[] { ("@FullName", (object)qualified), ("@Column", column.Name) }, cancellationToken);
                if (Convert.ToInt64(hasColumn, CultureInfo.InvariantCulture) != 0) continue;

                var ddl = $"ALTER TABLE {qualified} ADD [{column.Name}] {column.Definition};";
                await using (var command = connection.CreateCommand())
                {
                    command.CommandText = ddl;
                    await command.ExecuteNonQueryAsync(cancellationToken);
                }
                await writeLog(connection, batchId, "Schema", $"Schema/{schema}.{table}/{applied}",
                    $"add column {column.Name}", cancellationToken);
                Console.WriteLine($"[schema] {qualified}: add column {column.Name}");
                applied++;
            }
        }
        return applied;
    }

    private static IEnumerable<(string Name, string Definition)> ParseColumns(string tableBody)
    {
        foreach (var rawLine in tableBody.Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.Length == 0 || line.StartsWith("--", StringComparison.Ordinal)) continue;
            var match = ColumnLinePattern.Match(line);
            if (!match.Success) continue;

            var definition = match.Groups["definition"].Value.Trim();
            var commentIndex = definition.IndexOf("--", StringComparison.Ordinal);
            if (commentIndex >= 0) definition = definition[..commentIndex];
            definition = definition.Trim().TrimEnd(',').Trim();
            if (definition.Length == 0) continue;
            yield return (match.Groups["name"].Value, definition);
        }
    }

    private static async Task<object> ExecuteScalarAsync(
        DbConnection connection,
        string sql,
        IEnumerable<(string Name, object Value)> parameters,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = sql;
        foreach (var (name, value) in parameters)
        {
            var parameter = command.CreateParameter();
            parameter.ParameterName = name;
            parameter.Value = value;
            command.Parameters.Add(parameter);
        }
        return (await command.ExecuteScalarAsync(cancellationToken)) ?? 0L;
    }

    private static async Task<object> ExecuteScalarAsync(
        DbConnection connection,
        string sql,
        (string Name, object Value) parameter,
        CancellationToken cancellationToken)
        => await ExecuteScalarAsync(connection, sql, new[] { parameter }, cancellationToken);

    private static string CopyWithoutDboQualifier(string tablesDirectory)
    {
        var target = Path.Combine(Path.GetTempPath(), "agent-pilot-schema", Guid.NewGuid().ToString("N"));
        Directory.CreateDirectory(target);
        foreach (var file in Directory.GetFiles(tablesDirectory, "*.sql"))
        {
            var sql = File.ReadAllText(file).Replace("[dbo].", string.Empty, StringComparison.OrdinalIgnoreCase);
            File.WriteAllText(Path.Combine(target, Path.GetFileName(file)), sql);
        }
        return target;
    }
}
