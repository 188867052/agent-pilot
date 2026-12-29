namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-310：请求里「标记为 Utc」的时间入参统一归一化为 UTC。
/// System.Text.Json 把不带时区的 "2026-12-29T07:27:14" 解析为 DateTimeKind.Unspecified，
/// 直接 ToUniversalTime() 会按服务器本地时区（+08）再偏移，导致落库时间早 8 小时（Release 日志即因此显示 07:36 而非 15:36）。
/// 约定：*Utc 入参无时区标识一律按 UTC 解释；带 Z 的为 Utc；带偏移量的被解析为 Local，转 UTC。
/// </summary>
public static class UtcTime
{
    public static DateTime Normalize(DateTime value) => value.Kind switch
    {
        DateTimeKind.Utc => value,
        DateTimeKind.Local => value.ToUniversalTime(),
        _ => DateTime.SpecifyKind(value, DateTimeKind.Utc)
    };
}
