using System.Data.Common;
using System.Globalization;
using System.Text;
using System.Text.RegularExpressions;
using AgentPilot.Api.Models;

namespace AgentPilot.Api.Data;

/// <summary>
/// 声明式 schema 同步：以 Migrations/Tables/*.sql 为唯一来源，
/// 自动把线上库对齐到脚本定义——新增列、创建/重建/删除索引。
/// 列的 rename/delete 不做自动推断，仅告警提示手写 once 脚本。
/// </summary>
public static class SchemaSynchronizer
{
    private const string LogTable = "__MigrationLogs";

    // CREATE TABLE IF NOT EXISTS [T] ( ... ); —— 非贪婪匹配到第一个顶层 ");"
    private static readonly Regex CreateTablePattern = new(
        @"CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?\[(?<table>[^\]]+)\]\s*\((?<body>.*?)\)\s*;",
        RegexOptions.IgnoreCase | RegexOptions.Singleline | RegexOptions.Compiled);

    // CREATE [UNIQUE] INDEX [IF NOT EXISTS] [name] ON [table] (cols) [WHERE ...];
    private static readonly Regex CreateIndexPattern = new(
        @"CREATE\s+(?<unique>UNIQUE\s+)?INDEX\s+(?:IF\s+NOT\s+EXISTS\s+)?\[(?<name>[^\]]+)\]\s+ON\s+\[(?<table>[^\]]+)\]\s*\((?<cols>.*?)\)\s*(?<where>WHERE\b.*?)?\s*;",
        RegexOptions.IgnoreCase | RegexOptions.Singleline | RegexOptions.Compiled);

    // 以 [ColumnName] 开头的列定义行；表级约束（CONSTRAINT/PRIMARY/UNIQUE/FOREIGN/CHECK）不以 [ 开头。
    private static readonly Regex ColumnLinePattern = new(
        @"^\s*\[(?<name>[^\]]+)\]\s+(?<definition>.+?)\s*,?\s*$",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private sealed record ColumnDefinition(string Name, string Definition);
    private sealed record IndexDefinition(
        string Name, string Table, string RebuildSql, string NormalizedSql);
    private sealed record TableDefinition(string Name, List<ColumnDefinition> Columns, List<IndexDefinition> Indexes);

    /// <summary>解析所有表脚本，返回每张表的期望列与索引定义。</summary>
    private static List<TableDefinition> ParseTableScripts(string tablesDirectory)
    {
        var definitions = new List<TableDefinition>();
        foreach (var file in Directory.GetFiles(tablesDirectory, "*.sql").OrderBy(x => x, StringComparer.Ordinal))
        {
            var sql = File.ReadAllText(file);
            var tableMatch = CreateTablePattern.Match(sql);
            if (!tableMatch.Success) continue;

            var tableName = tableMatch.Groups["table"].Value;
            var columns = ParseColumns(tableMatch.Groups["body"].Value);
            var indexes = new List<IndexDefinition>();
            foreach (Match indexMatch in CreateIndexPattern.Matches(sql))
            {
                var uniqueKeyword = indexMatch.Groups["unique"].Success ? "UNIQUE " : string.Empty;
                var name = indexMatch.Groups["name"].Value;
                var table = indexMatch.Groups["table"].Value;
                var cols = CollapseWhitespace(indexMatch.Groups["cols"].Value);
                var where = indexMatch.Groups["where"].Success
                    ? CollapseWhitespace(indexMatch.Groups["where"].Value)
                    : string.Empty;
                var whereClause = where.Length > 0 ? " " + where : string.Empty;
                // 去掉 IF NOT EXISTS，便于定义变化时原样重建。
                var rebuildSql = $"CREATE {uniqueKeyword}INDEX [{name}] ON [{table}] ({cols}){whereClause};";
                indexes.Add(new IndexDefinition(name, table, rebuildSql,
                    NormalizeIndexSql(uniqueKeyword.Trim(), cols, where)));
            }
            definitions.Add(new TableDefinition(tableName, columns, indexes));
        }
        return definitions;
    }

    private static List<ColumnDefinition> ParseColumns(string tableBody)
    {
        var columns = new List<ColumnDefinition>();
        foreach (var rawLine in tableBody.Split('\n'))
        {
            var line = rawLine.Trim();
            if (line.Length == 0 || line.StartsWith("--", StringComparison.Ordinal)) continue;
            var match = ColumnLinePattern.Match(line);
            if (!match.Success) continue;

            var name = match.Groups["name"].Value;
            var definition = match.Groups["definition"].Value.Trim().TrimEnd(',').Trim();
            // 去掉行尾注释，避免把注释带进 ADD COLUMN。
            var commentIndex = definition.IndexOf("--", StringComparison.Ordinal);
            if (commentIndex >= 0) definition = definition[..commentIndex].Trim();
            if (definition.Length == 0) continue;
            columns.Add(new ColumnDefinition(name, definition));
        }
        return columns;
    }

    /// <summary>把线上库对齐到脚本定义，返回本次执行的 DDL 数量。</summary>
    public static async Task<int> SynchronizeAsync(
        DbConnection connection,
        string tablesDirectory,
        Func<DbConnection, string, string, string, string, CancellationToken, Task> writeLog,
        string batchId,
        CancellationToken cancellationToken)
    {
        var closeConnection = connection.State != System.Data.ConnectionState.Open;
        if (closeConnection)
            await connection.OpenAsync(cancellationToken);
        try
        {
            return await SynchronizeCoreAsync(connection, tablesDirectory, writeLog, batchId, cancellationToken);
        }
        finally
        {
            if (closeConnection)
                await connection.CloseAsync();
        }
    }

    private static async Task<int> SynchronizeCoreAsync(
        DbConnection connection,
        string tablesDirectory,
        Func<DbConnection, string, string, string, string, CancellationToken, Task> writeLog,
        string batchId,
        CancellationToken cancellationToken)
    {
        var definitions = ParseTableScripts(tablesDirectory);
        var applied = 0;
        foreach (var table in definitions)
        {
            if (!await TableExistsAsync(connection, table.Name, cancellationToken)) continue;

            var actualColumns = await LoadColumnsAsync(connection, table.Name, cancellationToken);
            var actualIndexes = await LoadIndexesAsync(connection, table.Name, cancellationToken);

            // 新增列：线上缺失则按脚本定义补上。
            foreach (var column in table.Columns)
            {
                if (actualColumns.Contains(column.Name, StringComparer.OrdinalIgnoreCase)) continue;
                var ddl = $"ALTER TABLE [{table.Name}] ADD COLUMN [{column.Name}] {column.Definition};";
                await ExecuteDdlAsync(connection, ddl, table.Name, $"add column {column.Name}", writeLog, batchId, applied, cancellationToken);
                applied++;
            }

            // 删除/重命名列：不自动推断，仅告警。
            foreach (var column in actualColumns)
            {
                if (table.Columns.Any(x => string.Equals(x.Name, column, StringComparison.OrdinalIgnoreCase))) continue;
                Console.Error.WriteLine(
                    $"[schema] WARNING: column [{table.Name}].[{column}] exists in database but not in table script. " +
                    "If this was a rename/delete, add a one-time script under Migrations/once/.");
            }

            // 索引：按规范化定义对比。定义变化视为 drop + create。
            var expectedByName = table.Indexes.ToDictionary(x => x.Name, StringComparer.OrdinalIgnoreCase);
            foreach (var actual in actualIndexes)
            {
                if (!expectedByName.TryGetValue(actual.Name, out var expected))
                {
                    // 线上多出的用户索引：脚本已删除，自动 DROP。
                    var ddl = $"DROP INDEX [{actual.Name}];";
                    await ExecuteDdlAsync(connection, ddl, table.Name, $"drop index {actual.Name}", writeLog, batchId, applied, cancellationToken);
                    applied++;
                    continue;
                }
                if (string.Equals(expected.NormalizedSql, actual.NormalizedSql, StringComparison.Ordinal))
                    continue;

                // 定义变化：先删后建。
                await ExecuteDdlAsync(connection, $"DROP INDEX [{actual.Name}];", table.Name,
                    $"rebuild index {actual.Name} (drop)", writeLog, batchId, applied, cancellationToken);
                applied++;
                await ExecuteDdlAsync(connection, expected.RebuildSql, table.Name,
                    $"rebuild index {actual.Name} (create)", writeLog, batchId, applied, cancellationToken);
                applied++;
            }

            // 脚本里有、线上没有的索引：创建。
            var actualNames = new HashSet<string>(actualIndexes.Select(x => x.Name), StringComparer.OrdinalIgnoreCase);
            foreach (var expected in table.Indexes)
            {
                if (actualNames.Contains(expected.Name)) continue;
                await ExecuteDdlAsync(connection, expected.RebuildSql, table.Name,
                    $"create index {expected.Name}", writeLog, batchId, applied, cancellationToken);
                applied++;
            }
        }
        return applied;
    }

    // 每条 DDL 独立自动提交：全部操作幂等（下一次启动会跳过已完成的列/索引），
    // 因此中途失败只留下已完成的部分，重启后自动补齐，不会破坏结构一致性。
    private static async Task ExecuteDdlAsync(
        DbConnection connection,
        string ddl,
        string table,
        string reason,
        Func<DbConnection, string, string, string, string, CancellationToken, Task> writeLog,
        string batchId,
        int sequence,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = ddl;
        await command.ExecuteNonQueryAsync(cancellationToken);
        await writeLog(connection, batchId, MigrationScriptType.Schema.ToString(),
            $"Schema/{table}/{sequence}", reason, cancellationToken);
        Console.WriteLine($"[schema] {table}: {reason}");
    }

    private static async Task<HashSet<string>> LoadColumnsAsync(
        DbConnection connection, string table, CancellationToken cancellationToken)
    {
        var columns = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT [name] FROM pragma_table_info(@Table);";
        AddParameter(command, "@Table", table);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken)) columns.Add(reader.GetString(0));
        return columns;
    }

    private sealed record ActualIndex(string Name, string NormalizedSql);

    private static async Task<List<ActualIndex>> LoadIndexesAsync(
        DbConnection connection, string table, CancellationToken cancellationToken)
    {
        var indexes = new List<ActualIndex>();
        await using var command = connection.CreateCommand();
        // sql IS NOT NULL 排除 sqlite_autoindex_*（UNIQUE/PK 约束自动建，无法 DROP）。
        command.CommandText = """
            SELECT [name], [sql] FROM sqlite_master
            WHERE type = 'index' AND tbl_name = @Table AND [sql] IS NOT NULL;
            """;
        AddParameter(command, "@Table", table);
        await using var reader = await command.ExecuteReaderAsync(cancellationToken);
        while (await reader.ReadAsync(cancellationToken))
        {
            var name = reader.GetString(0);
            var sql = reader.GetString(1);
            indexes.Add(new ActualIndex(name, NormalizeStoredIndexSql(sql)));
        }
        return indexes;
    }

    private static async Task<bool> TableExistsAsync(
        DbConnection connection, string table, CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.CommandText = "SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = @Name;";
        AddParameter(command, "@Name", table);
        return Convert.ToInt64(await command.ExecuteScalarAsync(cancellationToken), CultureInfo.InvariantCulture) > 0;
    }

    private static string NormalizeIndexSql(string uniqueKeyword, string cols, string where)
    {
        var prefix = uniqueKeyword.Equals("UNIQUE", StringComparison.Ordinal)
            ? "CREATE UNIQUE INDEX"
            : "CREATE INDEX";
        var whereClause = where.Length > 0 ? " " + where : string.Empty;
        return $"{prefix} ON ({cols}){whereClause}".Trim();
    }

    private static string NormalizeStoredIndexSql(string sql)
    {
        // 去掉 IF NOT EXISTS 与索引名，保留 UNIQUE 标志、列与 WHERE，用于和期望定义对比。
        var normalized = CollapseWhitespace(sql).Trim().TrimEnd(';').Trim();
        var unique = Regex.IsMatch(normalized, @"^CREATE\s+UNIQUE\s+INDEX", RegexOptions.IgnoreCase);
        normalized = Regex.Replace(normalized,
            @"^CREATE\s+(UNIQUE\s+)?INDEX\s+(IF\s+NOT\s+EXISTS\s+)?\[[^\]]+\]\s+ON\s+\[[^\]]+\]\s*",
            string.Empty, RegexOptions.IgnoreCase).Trim();
        var prefix = unique ? "CREATE UNIQUE INDEX" : "CREATE INDEX";
        return $"{prefix} ON {normalized}";
    }

    private static string CollapseWhitespace(string value)
        => Regex.Replace(value, @"\s+", " ").Trim();

    private static void AddParameter(DbCommand command, string name, object value)
    {
        var parameter = command.CreateParameter();
        parameter.ParameterName = name;
        parameter.Value = value;
        command.Parameters.Add(parameter);
    }
}

