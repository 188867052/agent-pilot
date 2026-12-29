using System.Collections.Concurrent;

namespace AgentPilot.Api.Infrastructure;

/// <summary>AP-305：MCP 限流判定结果。Allowed=false 时 Reason 为 rate（每分钟配额）或 concurrency（并发上限）。</summary>
public sealed record McpRateLimitResult(bool Allowed, string? Reason, int RetryAfterSeconds, int Limit);

/// <summary>
/// AP-305：/api/mcp 按用户（token 所属用户）的每分钟固定窗口配额 + 同时在途请求并发上限。
/// 进程内内存实现（单实例部署）；配额与并发数来自 AgentPilot:McpPermitPerMinute / McpMaxConcurrent。
/// </summary>
public sealed class McpRateLimiter
{
    private sealed class Window
    {
        public long Bucket = -1;
        public int Count;
        public int InFlight;
    }

    private readonly int _permitPerMinute;
    private readonly int _maxConcurrent;
    private readonly TimeProvider _time;
    private readonly ConcurrentDictionary<int, Window> _windows = new();

    public McpRateLimiter(int permitPerMinute, int maxConcurrent, TimeProvider? timeProvider = null)
    {
        _permitPerMinute = Math.Max(1, permitPerMinute);
        _maxConcurrent = Math.Max(1, maxConcurrent);
        _time = timeProvider ?? TimeProvider.System;
    }

    public int PermitPerMinute => _permitPerMinute;
    public int MaxConcurrent => _maxConcurrent;

    /// <summary>尝试获取一次调用许可；被拒绝时不占用配额与并发槽位。</summary>
    public McpRateLimitResult TryAcquire(int userId)
    {
        var now = _time.GetUtcNow();
        var unix = now.ToUnixTimeSeconds();
        var bucket = unix / 60;
        var window = _windows.GetOrAdd(userId, _ => new Window());
        lock (window)
        {
            if (window.Bucket != bucket)
            {
                window.Bucket = bucket;
                window.Count = 0;
            }
            if (window.InFlight >= _maxConcurrent)
                return new McpRateLimitResult(false, "concurrency", 1, _maxConcurrent);
            if (window.Count >= _permitPerMinute)
                return new McpRateLimitResult(false, "rate", Math.Max(1, 60 - (int)(unix % 60)), _permitPerMinute);
            window.Count++;
            window.InFlight++;
            return new McpRateLimitResult(true, null, 0, _permitPerMinute);
        }
    }

    /// <summary>请求处理结束（成功或异常）后释放并发槽位。</summary>
    public void Release(int userId)
    {
        if (!_windows.TryGetValue(userId, out var window)) return;
        lock (window)
        {
            if (window.InFlight > 0) window.InFlight--;
        }
    }
}
