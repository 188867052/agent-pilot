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

    /// <summary>AP-296：API 日志保留天数（0 或负数表示关闭自动清理）。</summary>
    public int ApiLogRetentionDays { get; set; } = 7;

    /// <summary>AP-296：/api/workbuddy/send 同步等待上限秒数，超时后立即返回任务 id 供轮询结果。</summary>
    public int WorkBuddySendWaitSeconds { get; set; } = 10;

    /// <summary>AP-296：WorkBuddy 异步作业最长执行秒数（超时标记 Failed，避免任务无限挂起）。</summary>
    public int WorkBuddySendJobTimeoutSeconds { get; set; } = 600;

    /// <summary>AP-296：告警评估窗口（分钟）。</summary>
    public int AlertWindowMinutes { get; set; } = 5;

    /// <summary>AP-296：窗口内慢调用（≥1s）达到该数量触发慢调用告警。</summary>
    public int AlertSlowCallsThreshold { get; set; } = 5;

    /// <summary>AP-296：窗口内调用量达到下限后，失败率百分比超过阈值触发失败率告警。</summary>
    public int AlertFailureRatePercent { get; set; } = 10;

    /// <summary>AP-296：窗口内失败率告警的最小调用量（避免低样本误报）。</summary>
    public int AlertFailureMinCalls { get; set; } = 20;

    /// <summary>AP-296：窗口内日志队列丢弃样本数达到该值触发日志丢弃告警。</summary>
    public int AlertDroppedLogsThreshold { get; set; } = 1;

    /// <summary>AP-296：数据库事务日志文件与数据文件大小之比（%）达到该值触发数据库增长告警。</summary>
    public int AlertDbLogRatioPercent { get; set; } = 80;

    /// <summary>AP-296：同类告警的静默冷却分钟数（冷却期内不重复产生新告警）。</summary>
    public int AlertCooldownMinutes { get; set; } = 30;

    /// <summary>AP-296：告警 Webhook 地址（可选，配置后新告警会 POST JSON 通知）。</summary>
    public string? AlertWebhookUrl { get; set; }

    /// <summary>AP-305：/api/mcp 按用户每分钟请求配额（超限返回 429）。</summary>
    public int McpPermitPerMinute { get; set; } = 120;

    /// <summary>AP-305：/api/mcp 按用户同时在途请求数上限（超限返回 429）。</summary>
    public int McpMaxConcurrent { get; set; } = 4;
}

/// <summary>SSO 接入配置，SsoClient 与 SsoSessionValidator 共用同一份强类型实例。</summary>
public sealed class SsoOptions
{
    public const string SectionName = "Sso";

    public bool Enabled { get; set; } = true;
    public string ServerUrl { get; set; } = "http://localhost:5083";
    public string ClientId { get; set; } = "agentpilot";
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
