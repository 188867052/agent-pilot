namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// AP-251：读缓存实现已统一到公共组件库 <c>SharedKit.AspNetCore.Caching</c>
/// （<c>IAppCache</c> / <c>CacheOptions</c> / <c>RedisAppCache</c>，配置节点同为 <c>Redis</c>）。
/// 这里只保留本项目自己的缓存作用域名常量。
/// </summary>
public static class CacheScopes
{
    /// <summary>跨项目汇总数据（项目列表等）。</summary>
    public const string Projects = "projects";

    /// <summary>系统变量表。</summary>
    public const string SystemVariables = "sysvars";

    /// <summary>AP-224 返工：跨项目日志表（Release 发布日志、Agent 处理日志）。</summary>
    public const string Logs = "logs";

    /// <summary>单项目作用域：看板 / 列表 / 迭代 / 仪表盘 / 项目详情等。</summary>
    public static string Project(string projectKey) => "proj:" + (projectKey ?? string.Empty).Trim().ToUpperInvariant();
}
