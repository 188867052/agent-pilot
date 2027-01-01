using System.Data.Common;
using System.Globalization;
using Microsoft.SqlServer.TransactSql.ScriptDom;

namespace AgentPilot.Api.Data;

/// <summary>
/// AP-251 / AP-347 / AP-380：声明式 schema 对齐。
/// - dbo 表脚本沿用公共组件库 <c>SharedKit.Data.SchemaSynchronizer</c>（支持补列、索引增删/重建）。
/// - AP-270 按模块拆 schema 后，表脚本统一写成 <c>[schema].[表名]</c>；共享实现只识别 dbo，
///   这里对带 schema 的表脚本追加「只补缺失列」的对齐：以 Migrations/Tables/*.sql 为唯一来源，
///   存量库启动时按列定义幂等补齐新增列，不自动删除或重建索引（INCLUDE / 过滤索引需按原有 DDL 保留）。
/// - AP-380：DDL 解析使用微软官方 T-SQL 解析器 <c>Microsoft.SqlServer.TransactSql.ScriptDom</c>
///   （与 SharedKit 1.6.0 一致），不再手写正则；多行列定义、约束、注释由语法树准确识别，
///   解析不到列或语法错误时输出告警，避免静默漏列。
/// </summary>
public static class SchemaSynchronizer
{
    private static readonly TSql160Parser Parser = new(initialQuotedIdentifiers: true);

    /// <summary>解析结果：(schema, table, 列定义列表)。列定义保留脚本原文（含多行定义）。</summary>
    internal sealed record ModuleTable(string Schema, string Table, IReadOnlyList<ModuleColumn> Columns);

    internal sealed record ModuleColumn(string Name, string Definition);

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
            foreach (var table in ParseModuleTableScripts(sql, Path.GetFileName(file)))
            {
                if (string.Equals(table.Schema, "dbo", StringComparison.OrdinalIgnoreCase)) continue;
                var qualified = $"[{table.Schema}].[{table.Table}]";

                var exists = await ExecuteScalarAsync(connection,
                    "SELECT CASE WHEN OBJECT_ID(@FullName, N'U') IS NULL THEN 0 ELSE 1 END;",
                    ("@FullName", (object)qualified), cancellationToken);
                if (Convert.ToInt64(exists, CultureInfo.InvariantCulture) == 0) continue;

                foreach (var column in table.Columns)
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
                    await writeLog(connection, batchId, "Schema", $"Schema/{table.Schema}.{table.Table}/{applied}",
                        $"add column {column.Name}", cancellationToken);
                    Console.WriteLine($"[schema] {qualified}: add column {column.Name}");
                    applied++;
                }
            }
        }
        return applied;
    }

    /// <summary>AP-380：用微软官方 ScriptDom 解析 CREATE TABLE 语法树（支持 IF/BEGIN/TRY 块与多行列定义）。</summary>
    internal static IReadOnlyList<ModuleTable> ParseModuleTableScripts(string sql, string sourceName = "(script)")
    {
        var fragment = Parser.Parse(new StringReader(sql), out var errors);
        if (errors is { Count: > 0 })
        {
            foreach (var error in errors)
                Console.Error.WriteLine($"[schema] WARNING: ScriptDom 解析 {sourceName} 失败 (行 {error.Line}, 列 {error.Column}): {error.Message}");
            return Array.Empty<ModuleTable>();
        }
        var tables = new List<ModuleTable>();
        if (fragment is not TSqlScript script) return tables;
        foreach (var batch in script.Batches)
            foreach (var statement in batch.Statements)
                CollectCreateTables(statement, sql, sourceName, tables);
        return tables;
    }

    private static void CollectCreateTables(
        TSqlStatement statement, string sql, string sourceName, List<ModuleTable> result)
    {
        switch (statement)
        {
            case CreateTableStatement create:
                var schema = create.SchemaObjectName.SchemaIdentifier?.Value ?? "dbo";
                var table = create.SchemaObjectName.BaseIdentifier?.Value ?? string.Empty;
                if (table.Length == 0) return;
                var columns = new List<ModuleColumn>();
                foreach (var column in create.Definition?.ColumnDefinitions ?? Enumerable.Empty<ColumnDefinition>())
                {
                    var name = column.ColumnIdentifier?.Value;
                    if (string.IsNullOrEmpty(name)) continue;
                    var definition = ExtractDefinition(sql, FragmentEndOffset(column.ColumnIdentifier), FragmentEndOffset(column));
                    if (definition.Length == 0) continue;
                    columns.Add(new ModuleColumn(name, definition));
                }
                if (columns.Count == 0)
                {
                    Console.Error.WriteLine($"[schema] WARNING: ScriptDom 在 {sourceName} 的 [{schema}].[{table}] 中未解析出列定义，请检查 DDL 是否合法或手写 once 脚本。");
                    return;
                }
                result.Add(new ModuleTable(schema, table, columns));
                break;
            case IfStatement ifStatement:
                if (ifStatement.ThenStatement is not null) CollectCreateTables(ifStatement.ThenStatement, sql, sourceName, result);
                if (ifStatement.ElseStatement is not null) CollectCreateTables(ifStatement.ElseStatement, sql, sourceName, result);
                break;
            case BeginEndBlockStatement block:
                foreach (var inner in block.StatementList.Statements) CollectCreateTables(inner, sql, sourceName, result);
                break;
            case TryCatchStatement tryCatch:
                foreach (var inner in tryCatch.TryStatements.Statements) CollectCreateTables(inner, sql, sourceName, result);
                foreach (var inner in tryCatch.CatchStatements.Statements) CollectCreateTables(inner, sql, sourceName, result);
                break;
        }
    }

    private static int FragmentEndOffset(TSqlFragment? fragment)
    {
        if (fragment is null) return 0;
        var stream = fragment.ScriptTokenStream;
        if (stream is not null && fragment.LastTokenIndex >= 0 && fragment.LastTokenIndex < stream.Count)
        {
            var token = stream[fragment.LastTokenIndex];
            return token.Offset + token.Text.Length;
        }
        return fragment.StartOffset;
    }

    private static string ExtractDefinition(string sql, int startOffset, int endOffset)
    {
        var length = Math.Max(0, Math.Min(sql.Length, endOffset + 1) - Math.Max(0, startOffset));
        var raw = sql.Substring(Math.Max(0, startOffset), length).Trim();
        // 去掉尾部逗号与行注释，保留多行类型/约束定义的原始文本。
        var lines = raw.Split('\n');
        var kept = new List<string>();
        foreach (var line in lines)
        {
            var commentIndex = line.IndexOf("--", StringComparison.Ordinal);
            var body = (commentIndex >= 0 ? line[..commentIndex] : line).Trim();
            if (body.Length > 0) kept.Add(body);
        }
        var definition = string.Join(" ", kept).Trim().TrimEnd(',').Trim();
        return definition;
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
