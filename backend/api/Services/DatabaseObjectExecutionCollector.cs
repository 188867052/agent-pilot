using System.Collections;
using System.Collections.Concurrent;
using System.Collections.Immutable;
using System.Data;
using System.Diagnostics;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Text.Json;
using System.Text.RegularExpressions;
using AgentPilot.Api.Models;
using Microsoft.Data.SqlClient;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-346：监听 SqlClient 诊断事件，采集所有 SQL 执行（存储过程、视图、函数与直接 SQL 语句）的耗时和参数。
/// 采集与落库均不阻塞业务请求；页面不展示这些样本。
/// </summary>
public sealed class DatabaseObjectExecutionCollector(
    IConfiguration configuration,
    DatabaseObjectExecutionLogWriter writer,
    ILogger<DatabaseObjectExecutionCollector> logger) : BackgroundService
{
    private const string BeforeEvent = "Microsoft.Data.SqlClient.WriteCommandBefore";
    private const string AfterEvent = "Microsoft.Data.SqlClient.WriteCommandAfter";
    private const string ErrorEvent = "Microsoft.Data.SqlClient.WriteCommandError";
    private const string MetadataRefreshInterval = "00:05:00";

    /// <summary>AP-346：直接 SQL 语句在统计里的类型标识。</summary>
    internal const string SqlObjectType = "Sql";

    /// <summary>AP-346：直接 SQL 语句指纹的最大长度（列宽 256）。</summary>
    internal const int SqlFingerprintMaxLength = 180;

    private const string SelfLogTable = "system.databaseobjectexecutionlogs";

    private static readonly Regex ExecPattern = new(
        @"\bEXEC(?:UTE)?\s+(?<object>(?:(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+)\s*\.\s*){0,2}(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+))",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex FromJoinPattern = new(
        @"\b(?:FROM|JOIN)\s+(?<object>(?:(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+)\s*\.\s*){0,2}(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+))",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex DmlTargetPattern = new(
        @"^\s*(?:INSERT\s+(?:TOP\s*\([^)]*\)\s*)?(?:INTO\s+)?|UPDATE\s+(?:TOP\s*\([^)]*\)\s*)?|DELETE\s+(?:TOP\s*\([^)]*\)\s*)?(?:FROM\s+)?|MERGE\s+(?:TOP\s*\([^)]*\)\s*)?(?:INTO\s+)?)(?<object>(?:(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+)\s*\.\s*){0,2}(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+))",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex FunctionCallPattern = new(
        @"(?<![\w.\]@#])(?<object>(?:(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+)\s*\.\s*){0,2}(?:\[[^\]]+\]|""[^""]+""|[\w$@#]+))\s*\(",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    /// <summary>DDL 与管理工作语句（建表、授权、备份等）不属于业务 SQL，不采集。</summary>
    private static readonly Regex AdministrativePattern = new(
        @"^\s*(?:CREATE|ALTER|DROP|TRUNCATE|GRANT|DENY|REVOKE|BACKUP|RESTORE|DBCC|USE)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex DmlPattern = new(
        @"^\s*(?:INSERT|UPDATE|DELETE|MERGE)\b",
        RegexOptions.IgnoreCase | RegexOptions.Compiled);

    private static readonly Regex BlockCommentPattern = new(@"/\*[\s\S]*?\*/", RegexOptions.Compiled);
    private static readonly Regex LineCommentPattern = new(@"--[^\r\n]*", RegexOptions.Compiled);
    private static readonly Regex StringLiteralPattern = new(@"N?'(?:[^']|'')*'", RegexOptions.IgnoreCase | RegexOptions.Compiled);
    private static readonly Regex NumberLiteralPattern = new(@"(?<![\w@#$])\d+(?:\.\d+)?(?![\w@#$])", RegexOptions.Compiled);
    private static readonly Regex WhitespacePattern = new(@"\s+", RegexOptions.Compiled);

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = false
    };

    private readonly ConcurrentDictionary<Guid, PendingCommand> _pending = new();
    private readonly List<IDisposable> _subscriptions = [];
    private readonly Lock _subscriptionLock = new();
    private ImmutableDictionary<string, string> _objects = ImmutableDictionary.Create<string, string>(StringComparer.OrdinalIgnoreCase);

    protected override async Task ExecuteAsync(CancellationToken stoppingToken)
    {
        using var allListeners = DiagnosticListener.AllListeners.Subscribe(new ListenerObserver(OnListener));
        await RefreshMetadataAsync(stoppingToken);
        using var timer = new PeriodicTimer(TimeSpan.Parse(MetadataRefreshInterval));
        while (await timer.WaitForNextTickAsync(stoppingToken))
            await RefreshMetadataAsync(stoppingToken);
    }

    internal async Task RefreshMetadataAsync(CancellationToken cancellationToken = default)
    {
        var connectionString = configuration.GetConnectionString("Default");
        if (string.IsNullOrWhiteSpace(connectionString)) return;

        try
        {
            await using var connection = new SqlConnection(connectionString);
            await connection.OpenAsync(cancellationToken);
            await using var command = connection.CreateCommand();
            command.CommandText = """
                SELECT [type], QUOTENAME(SCHEMA_NAME([schema_id])) + N'.' + QUOTENAME([name])
                FROM [sys].[objects]
                WHERE [type] IN (N'P', N'PC', N'V', N'FN', N'IF', N'TF', N'TR', N'TA');
                """;
            await using var reader = await command.ExecuteReaderAsync(cancellationToken);
            var builder = ImmutableDictionary.CreateBuilder<string, string>(StringComparer.OrdinalIgnoreCase);
            while (await reader.ReadAsync(cancellationToken))
            {
                var type = reader.GetString(0).Trim();
                var name = reader.GetString(1);
                builder[NormalizeObjectName(name)] = type switch
                {
                    "V" => "View",
                    "FN" or "IF" or "TF" => "Function",
                    "TR" or "TA" => "Trigger",
                    _ => "StoredProcedure"
                };
            }
            _objects = builder.ToImmutable();
        }
        catch (Exception exception) when (exception is not OperationCanceledException)
        {
            logger.LogWarning(exception, "AP-346 database object metadata refresh failed; keeping the previous snapshot.");
        }
    }

    private void OnListener(DiagnosticListener listener)
    {
        if (!string.Equals(listener.Name, "SqlClientDiagnosticListener", StringComparison.Ordinal)) return;
        var subscription = listener.Subscribe(new EventObserver(OnEvent));
        lock (_subscriptionLock)
            _subscriptions.Add(subscription);
    }

    private void OnEvent(KeyValuePair<string, object?> pair)
    {
        try
        {
            if (pair.Key == BeforeEvent) OnCommandBefore(pair.Value);
            else if (pair.Key is AfterEvent or ErrorEvent) OnCommandCompleted(pair.Value, pair.Key == ErrorEvent);
        }
        catch
        {
            // 诊断采集绝不能影响 SqlClient 命令执行。
        }
    }

    private void OnCommandBefore(object? payload)
    {
        if (payload is null) return;
        var operationId = GetOperationId(payload);
        var command = GetCommand(payload);
        if (!operationId.HasValue || command is null) return;

        var objects = ResolveObjects(command, _objects);
        if (objects.Count == 0) return;
        _pending[operationId.Value] = new PendingCommand(
            GetTimestamp(payload),
            command,
            objects);
    }

    private void OnCommandCompleted(object? payload, bool failed)
    {
        if (payload is null) return;
        var operationId = GetOperationId(payload);
        if (!operationId.HasValue || !_pending.TryRemove(operationId.Value, out var pending)) return;

        var durationMs = Math.Max(0, (long)TimeSpan.FromSeconds(
            (double)(Stopwatch.GetTimestamp() - pending.StartedTimestamp) / Stopwatch.Frequency).TotalMilliseconds);
        var executedAtUnixMs = DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();
        var parametersJson = SerializeParameters(pending.Command);
        var errorMessage = failed ? Limit(GetProperty(payload, "Exception")?.ToString(), 1000) : null;

        foreach (var tracked in pending.Objects)
        {
            writer.TryEnqueue(new DatabaseObjectExecutionLog
            {
                ExecutedAtUtc = DateTimeOffset.FromUnixTimeMilliseconds(executedAtUnixMs),
                ExecutedAtUnixMs = executedAtUnixMs,
                ObjectType = tracked.ObjectType,
                ObjectName = tracked.ObjectName,
                DurationMs = durationMs,
                Succeeded = !failed,
                Operation = Limit(GetProperty(payload, "Operation")?.ToString(), 64),
                ErrorMessage = errorMessage,
                ParametersJson = parametersJson
            });
        }
    }

    internal static IReadOnlyList<TrackedObject> ResolveObjects(SqlCommand command, ImmutableDictionary<string, string> objects)
    {
        var result = new List<TrackedObject>();
        var seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

        void Add(string name, string type)
        {
            if (seen.Add(name)) result.Add(new TrackedObject(name, type));
        }

        if (command.CommandType == CommandType.StoredProcedure)
        {
            var name = NormalizeObjectName(command.CommandText);
            if (!IsSystemObject(name)) Add(name, "StoredProcedure");
            return result;
        }

        var sql = command.CommandText;
        if (string.IsNullOrWhiteSpace(sql) || AdministrativePattern.IsMatch(sql)) return result;

        if (!DmlPattern.IsMatch(sql))
        {
            foreach (Match match in ExecPattern.Matches(sql))
            {
                var name = NormalizeObjectName(match.Groups["object"].Value);
                if (IsSystemObject(name)) continue;
                if (objects.TryGetValue(name, out var type)) Add(name, type);
                else if (!name.Contains('.')) Add("dbo." + name, "StoredProcedure");
            }

            foreach (Match match in FromJoinPattern.Matches(sql))
            {
                var name = NormalizeObjectName(match.Groups["object"].Value);
                if (objects.TryGetValue(name, out var type) && type is "View" or "Function") Add(name, type);
            }

            foreach (Match match in FunctionCallPattern.Matches(sql))
            {
                var name = NormalizeObjectName(match.Groups["object"].Value);
                if (objects.TryGetValue(name, out var type) && type is "Function" or "Trigger") Add(name, type);
            }
        }

        // AP-346：存储过程之外的业务 SQL（内联查询、EF 查询、增删改）统一归入「SQL 语句」类型，
        // 让统计覆盖应用发出的全部 SQL，而不只是存储过程和视图。
        if (!result.Any(item => item.ObjectType == "StoredProcedure") && ReferencesUserObject(sql))
            Add(FingerprintSql(sql), SqlObjectType);

        return result;
    }

    /// <summary>判断语句是否引用了用户数据对象（排除 sys / INFORMATION_SCHEMA 与统计自身落库表）。</summary>
    internal static bool ReferencesUserObject(string sql)
    {
        var names = new List<string>();
        foreach (Match match in FromJoinPattern.Matches(sql)) names.Add(match.Groups["object"].Value);
        foreach (Match match in DmlTargetPattern.Matches(sql)) names.Add(match.Groups["object"].Value);

        foreach (var raw in names)
        {
            var name = NormalizeObjectName(raw);
            if (name.Length == 0) continue;
            if (name.StartsWith("sys.", StringComparison.OrdinalIgnoreCase)
                || name.StartsWith("information_schema.", StringComparison.OrdinalIgnoreCase)) continue;
            if (name.Equals(SelfLogTable, StringComparison.OrdinalIgnoreCase)) continue;
            return true;
        }
        return false;
    }

    /// <summary>把 SQL 文本归一化为稳定的统计名称：去注释、字面量替换为占位符、压缩空白，超长时附哈希。</summary>
    internal static string FingerprintSql(string sql)
    {
        var text = BlockCommentPattern.Replace(sql, " ");
        text = LineCommentPattern.Replace(text, " ");
        text = StringLiteralPattern.Replace(text, "'?'");
        text = NumberLiteralPattern.Replace(text, "?");
        text = WhitespacePattern.Replace(text, " ").Trim();
        if (text.Length <= SqlFingerprintMaxLength) return text;
        var hash = Convert.ToHexString(SHA256.HashData(Encoding.UTF8.GetBytes(text)))[..8].ToLowerInvariant();
        return text[..(SqlFingerprintMaxLength - 12)].TrimEnd() + " … #" + hash;
    }

    internal static string SerializeParameters(SqlCommand command)
    {
        var parameters = new List<object>();
        foreach (SqlParameter parameter in command.Parameters)
        {
            var sensitive = IsSensitiveParameter(parameter.ParameterName);
            parameters.Add(new
            {
                Name = parameter.ParameterName,
                Type = parameter.SqlDbType.ToString(),
                Direction = parameter.Direction.ToString(),
                Size = parameter.Size,
                Value = sensitive ? "[REDACTED]" : FormatParameterValue(parameter.Value)
            });
        }
        return JsonSerializer.Serialize(parameters, JsonOptions);
    }

    internal static string NormalizeObjectName(string value)
    {
        var parts = value.Trim().Split('.', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries);
        var clean = parts.Select(Unquote).Where(part => part.Length > 0).ToArray();
        if (clean.Length == 0) return string.Empty;
        if (clean.Length == 1) return "dbo." + clean[0];
        return clean[^2] + "." + clean[^1];
    }

    private static string Unquote(string value)
    {
        value = value.Trim();
        if (value.Length >= 2 && ((value[0] == '[' && value[^1] == ']') || (value[0] == '"' && value[^1] == '"')))
            return value[1..^1].Replace("]]", "]").Replace("\"\"", "\"");
        return value;
    }

    private static bool IsSystemObject(string name)
        => name.StartsWith("sys.", StringComparison.OrdinalIgnoreCase)
           || name.Equals("dbo.sp_executesql", StringComparison.OrdinalIgnoreCase)
           || name.Equals("dbo.sp_prepexec", StringComparison.OrdinalIgnoreCase)
           || name.Equals("dbo.sp_execute", StringComparison.OrdinalIgnoreCase);

    private static bool IsSensitiveParameter(string? name)
    {
        if (string.IsNullOrWhiteSpace(name)) return false;
        return name.Contains("password", StringComparison.OrdinalIgnoreCase)
               || name.Contains("passwd", StringComparison.OrdinalIgnoreCase)
               || name.Contains("pwd", StringComparison.OrdinalIgnoreCase)
               || name.Contains("token", StringComparison.OrdinalIgnoreCase)
               || name.Contains("secret", StringComparison.OrdinalIgnoreCase)
               || name.Contains("authorization", StringComparison.OrdinalIgnoreCase)
               || name.Contains("apikey", StringComparison.OrdinalIgnoreCase)
               || name.Contains("api_key", StringComparison.OrdinalIgnoreCase)
               || name.Contains("credential", StringComparison.OrdinalIgnoreCase);
    }

    private static string? FormatParameterValue(object? value)
    {
        var text = value switch
        {
            null or DBNull => null,
            byte[] bytes => Convert.ToHexString(bytes),
            DateTime dateTime => dateTime.ToString("O"),
            DateTimeOffset dateTimeOffset => dateTimeOffset.ToString("O"),
            _ => value.ToString()
        };
        return text is null ? null : Limit(text, 2000);
    }

    private static string? Limit(string? value, int maxLength)
        => value is null ? null : value.Length <= maxLength ? value : value[..maxLength];

    private static Guid? GetOperationId(object payload)
    {
        var value = GetProperty(payload, "OperationId");
        return value switch
        {
            Guid guid => guid,
            string text when Guid.TryParse(text, out var parsed) => parsed,
            _ => null
        };
    }

    private static SqlCommand? GetCommand(object payload)
    {
        var value = GetProperty(payload, "Command");
        if (value is SqlCommand command) return command;
        if (value is IDictionary dictionary)
            return dictionary["Command"] as SqlCommand;
        return null;
    }

    private static long GetTimestamp(object payload)
        => GetProperty(payload, "Timestamp") is long timestamp ? timestamp : Stopwatch.GetTimestamp();

    private static object? GetProperty(object payload, string name)
    {
        var property = payload.GetType().GetProperty(name, BindingFlags.Public | BindingFlags.Instance);
        return property?.GetValue(payload);
    }

    private sealed record PendingCommand(long StartedTimestamp, SqlCommand Command, IReadOnlyList<TrackedObject> Objects);

    internal sealed record TrackedObject(string ObjectName, string ObjectType);

    private sealed class ListenerObserver(Action<DiagnosticListener> next) : IObserver<DiagnosticListener>
    {
        public void OnNext(DiagnosticListener value) => next(value);
        public void OnCompleted() { }
        public void OnError(Exception error) { }
    }

    private sealed class EventObserver(Action<KeyValuePair<string, object?>> next) : IObserver<KeyValuePair<string, object?>>
    {
        public void OnNext(KeyValuePair<string, object?> value) => next(value);
        public void OnCompleted() { }
        public void OnError(Exception error) { }
    }

    public override void Dispose()
    {
        lock (_subscriptionLock)
        {
            foreach (var subscription in _subscriptions) subscription.Dispose();
            _subscriptions.Clear();
        }
        base.Dispose();
    }
}
