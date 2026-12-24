using System.Text.Json;

namespace AgentPilot.Api.Middleware;

/// <summary>
/// AP-192：从 MCP（JSON-RPC 2.0）请求体中提取「方法名 + 被调用的工具名」，
/// 用于把 /api/mcp 的每一次调用落到 API 日志里，让 MCP 设置页可以按工具排查。
/// 只做只读解析，不改变请求体内容；解析失败一律返回空，不影响正常请求。
/// </summary>
public static class McpRequestProbe
{
    public const string ToolsCallMethod = "tools/call";

    /// <summary>最多解析的请求体字符数，避免超大 body 拖慢请求。</summary>
    public const int MaxProbeChars = 32 * 1024;

    /// <summary>批量请求最多探测的元素个数。</summary>
    public const int MaxBatchItems = 16;

    public static (string? Method, string? Tool) Probe(string? json)
    {
        if (string.IsNullOrWhiteSpace(json))
            return (null, null);

        try
        {
            using var document = JsonDocument.Parse(json);
            var root = document.RootElement;

            if (root.ValueKind == JsonValueKind.Array)
            {
                var methods = new List<string>();
                var tools = new List<string>();
                foreach (var item in root.EnumerateArray())
                {
                    if (methods.Count >= MaxBatchItems)
                        break;
                    Collect(item, methods, tools);
                }

                return (Join(methods), Join(tools));
            }

            var single = new List<string>();
            var singleTools = new List<string>();
            Collect(root, single, singleTools);
            return (Join(single), Join(singleTools));
        }
        catch (JsonException)
        {
            return (null, null);
        }
    }

    private static void Collect(JsonElement item, List<string> methods, List<string> tools)
    {
        if (item.ValueKind != JsonValueKind.Object)
            return;

        var method = ReadString(item, "method");
        if (string.IsNullOrWhiteSpace(method))
            return;

        AddUnique(methods, method);

        if (!string.Equals(method, ToolsCallMethod, StringComparison.Ordinal))
            return;

        if (!item.TryGetProperty("params", out var parameters)
            || parameters.ValueKind != JsonValueKind.Object)
        {
            return;
        }

        var tool = ReadString(parameters, "name");
        if (!string.IsNullOrWhiteSpace(tool))
            AddUnique(tools, tool);
    }

    private static string? ReadString(JsonElement element, string propertyName)
        => element.TryGetProperty(propertyName, out var value) && value.ValueKind == JsonValueKind.String
            ? value.GetString()
            : null;

    private static void AddUnique(List<string> values, string value)
    {
        if (!values.Contains(value, StringComparer.Ordinal))
            values.Add(value);
    }

    private static string? Join(List<string> values)
        => values.Count == 0 ? null : string.Join(",", values);
}
