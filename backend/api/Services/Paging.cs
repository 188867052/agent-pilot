namespace AgentPilot.Api.Services;

/// <summary>
/// AP-277：分页参数归一化的公共实现。各日志/列表服务（Release 日志、Agent 处理日志、API 日志、
/// API 响应统计、定时任务运行日志）都按同一约定计算页码、页大小、总页数与跳过条数，统一收敛到这里，
/// 避免每个服务各写一遍 Math.Max / Math.Clamp / Math.Ceiling。
/// </summary>
public static class Paging
{
    /// <summary>未显式指定上限时每页最多返回 100 条。</summary>
    public const int DefaultMaxPageSize = 100;

    /// <summary>页码至少为 1（非法值按第 1 页处理），页大小钳制在 [1, maxPageSize]。</summary>
    public static (int Page, int PageSize) Normalize(int page, int pageSize, int maxPageSize = DefaultMaxPageSize)
        => (Math.Max(1, page), Math.Clamp(pageSize, 1, maxPageSize));

    /// <summary>
    /// 带默认页大小的归一化：pageSize 未传（≤0）时取 defaultPageSize，再钳制到 [1, maxPageSize]。
    /// </summary>
    public static (int Page, int PageSize) NormalizeOrDefault(int page, int pageSize, int defaultPageSize, int maxPageSize = DefaultMaxPageSize)
        => (Math.Max(1, page), Math.Clamp(pageSize <= 0 ? defaultPageSize : pageSize, 1, maxPageSize));

    /// <summary>总页数至少为 1（空结果也返回 1 页）；total 用 long 以兼容聚合计数。</summary>
    public static int TotalPages(long total, int pageSize)
        => Math.Max(1, (int)Math.Ceiling(total / (double)pageSize));

    /// <summary>当前页之前需要跳过的条数。</summary>
    public static int Skip(int page, int pageSize) => Math.Max(0, (page - 1) * pageSize);
}
