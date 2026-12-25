using Microsoft.Extensions.Configuration;
using Microsoft.Extensions.DependencyInjection;

namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// 集中管理运行参数：分页上限、限流阈值、缓存时长、超时与日志脱敏字段。
/// 所有值都有安全默认值，appsettings.json 的 AgentPilot 节可按环境覆盖。
/// </summary>
public sealed class AgentPilotOptions
{
    public const string SectionName = "AgentPilot";

    /// <summary>单次 issue 查询允许返回的最大条数，防止一次性拉出超大结果集。</summary>
    public int MaxIssuesPerQuery { get; set; } = 2000;

    /// <summary>历史记录分页允许的每页最大条数。</summary>
    public int MaxHistoryPageSize { get; set; } = 100;

    /// <summary>历史记录默认每页条数。</summary>
    public int DefaultHistoryPageSize { get; set; } = 20;

    /// <summary>历史快照中文本字段的最大保留长度。</summary>
    public int HistorySnippetLength { get; set; } = 200;

    /// <summary>拖拽排序时相邻 Rank 的步长。</summary>
    public double RankStep { get; set; } = 1024;

    /// <summary>登录接口每分钟（按对端 IP）允许的尝试次数。</summary>
    public int LoginPermitPerMinute { get; set; } = 10;

    /// <summary>SSO 会话校验结果缓存秒数。</summary>
    public int SsoSessionCacheSeconds { get; set; } = 5;

    /// <summary>SSO 会话校验缓存的最大条目数，防止内存无界增长。</summary>
    public int SsoSessionCacheSizeLimit { get; set; } = 1000;

    /// <summary>访问外部服务（SSO）的 HTTP 超时秒数。</summary>
    public int ExternalHttpTimeoutSeconds { get; set; } = 10;

    /// <summary>请求日志中需要打码的 query 参数名（不区分大小写）。</summary>
    public string[] SensitiveQueryKeys { get; set; } =
        ["token", "accessToken", "password", "clientSecret", "sessionHash", "ticket"];

    /// <summary>仅记录 /api 请求日志；静态资源和页面不产生业务日志噪音。</summary>
    public bool LogApiRequestsOnly { get; set; } = true;
}

/// <summary>SSO 接入配置，SsoClient 与 SsoSessionValidator 共用同一份强类型实例。</summary>
public sealed class SsoOptions
{
    public const string SectionName = "Sso";

    public bool Enabled { get; set; } = true;
    public string ServerUrl { get; set; } = "http://localhost:5083";
    public string ClientId { get; set; } = "agent-pilot";
    public string ClientSecret { get; set; } = string.Empty;
    public string RedirectUri { get; set; } = "http://localhost:5174/api/auth/sso/callback";

    /// <summary>兼容直接传入 IConfiguration 的调用方，统一走同一套配置绑定。</summary>
    public static SsoOptions FromConfiguration(IConfiguration configuration)
    {
        var options = new SsoOptions();
        configuration.GetSection(SectionName).Bind(options);
        return options;
    }
}
