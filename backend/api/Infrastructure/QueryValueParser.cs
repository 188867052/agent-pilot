namespace AgentPilot.Api.Infrastructure;

/// <summary>AP-143: 查询串中逗号分隔枚举/整数列表的统一解析，避免各服务重复实现。</summary>
public static class QueryValueParser
{
    public static HashSet<T> ParseEnumList<T>(string? raw) where T : struct, Enum
        => Parse<T>(raw, TryParseEnum<T>);

    public static HashSet<int> ParseIdList(string? raw)
        => Parse<int>(raw, int.TryParse);

    private delegate bool TryParse<T>(string input, out T value);

    private static bool TryParseEnum<T>(string input, out T value) where T : struct, Enum
        => Enum.TryParse(input, ignoreCase: true, out value);

    private static HashSet<T> Parse<T>(string? raw, TryParse<T> tryParse)
    {
        var result = new HashSet<T>();
        if (string.IsNullOrWhiteSpace(raw)) return result;

        foreach (var part in raw.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            if (tryParse(part, out var value)) result.Add(value);
        }
        return result;
    }
}
