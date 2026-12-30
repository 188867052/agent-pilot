using System.Data.Common;
using System.Diagnostics;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;

namespace AgentPilot.Api.Data;

/// <summary>
/// AP-317：数据库视图更新器（参照 SharedKit.StoredProcedureRunner 的实现约定）。
/// <c>Migrations/Views/*.sql</c> 每文件一个 <c>CREATE OR ALTER VIEW [dbo].[vw...]</c>，
/// 每次进程启动（= 每次发布）全量执行，天然幂等；执行记录写入 <c>__MigrationLogs</c>
/// （<c>ScriptType='View'</c>, <c>Name='Views/&lt;文件名&gt;'</c>），失败阻止启动。
/// </summary>
public static class ViewRunner
{
    public const string ScriptType = "View";

    public sealed record ViewOptions(string? ReleaseRef = null);

    public sealed record ValidationResult(IReadOnlyList<string> Errors, IReadOnlyList<string> ViewNames)
    {
        public bool IsValid => Errors.Count == 0;
    }

    public static ValidationResult ValidateDirectory(string viewsDirectory)
    {
        var errors = new List<string>();
        var names = new List<string>();
        if (!Directory.Exists(viewsDirectory))
            return new ValidationResult(["Views directory not found: " + viewsDirectory], names);

        foreach (var file in OrderedSql(viewsDirectory))
        {
            var fileName = Path.GetFileName(file);
            var viewName = Path.GetFileNameWithoutExtension(file);
            if (!Regex.IsMatch(viewName, @"^vw[A-Za-z0-9_]*$"))
                errors.Add($"{fileName}: view file name must start with 'vw' (alphanumeric/underscore).");

            var bytes = File.ReadAllBytes(file);
            if (bytes.Length >= 3 && bytes[0] == 0xEF && bytes[1] == 0xBB && bytes[2] == 0xBF)
                errors.Add($"{fileName}: UTF-8 BOM is not allowed.");
            var sql = Encoding.UTF8.GetString(bytes);
            if (sql.Contains('\r'))
                errors.Add($"{fileName}: only LF line endings are allowed.");
            if (Regex.IsMatch(sql, @"(?im)^\s*GO\s*$"))
                errors.Add($"{fileName}: GO batch separator is not allowed.");
            if (Regex.IsMatch(sql, @"(?i)\bDROP\s+VIEW\b"))
                errors.Add($"{fileName}: DROP VIEW is not allowed; use CREATE OR ALTER VIEW.");
            if (Regex.IsMatch(sql, @"(?i)\bSELECT\s+\*"))
                errors.Add($"{fileName}: SELECT * is not allowed in view definitions.");
            if (!Regex.IsMatch(sql, $@"(?i)\bCREATE\s+OR\s+ALTER\s+VIEW\s+\[dbo\]\.\[{Regex.Escape(viewName)}\]\s+AS\b"))
                errors.Add($"{fileName}: expected 'CREATE OR ALTER VIEW [dbo].[{viewName}] AS'.");
            names.Add(viewName);
        }
        return new ValidationResult(errors, names);
    }

    public static async Task ApplyAsync(
        DbConnection connection,
        string viewsDirectory,
        ViewOptions? options = null,
        CancellationToken cancellationToken = default)
    {
        options ??= new ViewOptions();
        var validation = ValidateDirectory(viewsDirectory);
        if (!validation.IsValid)
            throw new InvalidOperationException("View validation failed: " + string.Join("; ", validation.Errors));

        var closeConnection = connection.State != System.Data.ConnectionState.Open;
        if (closeConnection)
            await connection.OpenAsync(cancellationToken);
        try
        {
            var batchId = string.IsNullOrWhiteSpace(options.ReleaseRef)
                ? "nogit-" + Guid.NewGuid().ToString("N")[..12]
                : options.ReleaseRef;
            foreach (var file in OrderedSql(viewsDirectory))
            {
                var fileName = Path.GetFileName(file);
                var sql = await File.ReadAllTextAsync(file, cancellationToken);
                var checksum = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(sql.Replace("\r\n", "\n")))).ToLowerInvariant();
                var stopwatch = Stopwatch.StartNew();
                await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
                try
                {
                    await using (var command = connection.CreateCommand())
                    {
                        command.Transaction = transaction;
                        command.CommandText = sql;
                        command.CommandTimeout = 60;
                        await command.ExecuteNonQueryAsync(cancellationToken);
                    }
                    stopwatch.Stop();
                    await WriteLogAsync(connection, transaction, batchId, "Views/" + fileName, checksum,
                        "Applied", stopwatch.ElapsedMilliseconds, null, cancellationToken);
                    await transaction.CommitAsync(cancellationToken);
                    Console.WriteLine($"[view] Views/{fileName} applied ({stopwatch.ElapsedMilliseconds} ms).");
                }
                catch (Exception exception)
                {
                    stopwatch.Stop();
                    await transaction.RollbackAsync(cancellationToken);
                    await WriteLogAsync(connection, transaction, batchId, "Views/" + fileName, checksum,
                        "Failed", stopwatch.ElapsedMilliseconds, exception.Message, cancellationToken);
                    throw;
                }
            }
        }
        finally
        {
            if (closeConnection)
                await connection.CloseAsync();
        }
    }

    private static async Task WriteLogAsync(
        DbConnection connection,
        DbTransaction? transaction,
        string batchId,
        string name,
        string checksum,
        string status,
        long durationMs,
        string? message,
        CancellationToken cancellationToken)
    {
        await using var command = connection.CreateCommand();
        command.Transaction = transaction;
        command.CommandText = """
            INSERT INTO [dbo].[__MigrationLogs]
                ([BatchId], [ScriptType], [Name], [Checksum], [Status], [DurationMs], [Message], [AppliedAt])
            VALUES
                (@BatchId, @ScriptType, @Name, @Checksum, @Status, @DurationMs, @Message, @AppliedAt);
            """;
        AddParameter(command, "@BatchId", batchId);
        AddParameter(command, "@ScriptType", ScriptType);
        AddParameter(command, "@Name", name);
        AddParameter(command, "@Checksum", checksum);
        AddParameter(command, "@Status", status);
        AddParameter(command, "@DurationMs", durationMs);
        AddParameter(command, "@Message", message ?? string.Empty);
        AddParameter(command, "@AppliedAt", DateTime.UtcNow);
        await command.ExecuteNonQueryAsync(cancellationToken);
    }

    private static void AddParameter(DbCommand command, string name, object value)
    {
        var parameter = command.CreateParameter();
        parameter.ParameterName = name;
        parameter.Value = value;
        command.Parameters.Add(parameter);
    }

    private static List<string> OrderedSql(string directory)
    {
        var files = Directory.GetFiles(directory, "*.sql")
            .ToDictionary(path => Path.GetFileName(path) ?? string.Empty, path => path, StringComparer.OrdinalIgnoreCase);
        var ordered = new List<string>();
        var listed = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        var orderFile = Path.Combine(directory, "_Order.txt");
        if (File.Exists(orderFile))
        {
            foreach (var rawLine in File.ReadAllLines(orderFile))
            {
                var fileName = rawLine.Trim();
                if (fileName.Length == 0 || fileName.StartsWith('#')) continue;
                if (files.TryGetValue(fileName, out var path) && listed.Add(fileName))
                    ordered.Add(path);
                else if (!files.ContainsKey(fileName))
                    Console.Error.WriteLine($"[view] {fileName} in _Order.txt not found.");
            }
        }
        foreach (var pair in files.Where(pair => !listed.Contains(pair.Key)).OrderBy(pair => pair.Key, StringComparer.Ordinal))
            ordered.Add(pair.Value);
        return ordered;
    }
}
