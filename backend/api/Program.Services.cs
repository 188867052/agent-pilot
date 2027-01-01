using System.Text;
using System.Text.Json.Serialization;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Mapping;
using AgentPilot.Api.Models;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authentication.JwtBearer;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.Http;
using Microsoft.Extensions.Options;
using Microsoft.IdentityModel.Tokens;

public partial class Program
{
    /// <summary>集中注册所有服务，按职责分组，便于维护。</summary>
    private static void ConfigureServices(WebApplicationBuilder builder)
    {
        AddConfiguration(builder);
        AddCoreServices(builder);
        AddRateLimiting(builder);
        AddAuthentication(builder);
        AddDomainServices(builder);
    }

    private static void AddConfiguration(WebApplicationBuilder builder)
    {
        builder.Services.Configure<AgentPilotOptions>(builder.Configuration.GetSection(AgentPilotOptions.SectionName));
        builder.Services.Configure<SsoOptions>(builder.Configuration.GetSection(SsoOptions.SectionName));
        builder.Services.Configure<SiteDirectoryOptions>(builder.Configuration.GetSection(SiteDirectoryOptions.SectionName));
        builder.Services.Configure<CacheOptions>(builder.Configuration.GetSection(CacheOptions.SectionName));
    }

    private static void AddCoreServices(WebApplicationBuilder builder)
    {
        var runtime = new AgentPilotOptions();
        builder.Configuration.GetSection(AgentPilotOptions.SectionName).Bind(runtime);
        var externalTimeout = TimeSpan.FromSeconds(Math.Max(1, runtime.ExternalHttpTimeoutSeconds));
        // AP-305：附件上传策略（单文件 / 单请求上限、扩展名与 MIME 白名单），可在 AgentPilot:Attachments 节覆盖。
        var attachmentPolicy = new AttachmentPolicy();
        builder.Configuration.GetSection(AgentPilotOptions.SectionName + ":Attachments").Bind(attachmentPolicy);
        builder.Services.AddSingleton(attachmentPolicy);
        // AP-305：/api/mcp 按用户限流（每分钟配额 + 同时并发上限）。
        builder.Services.AddSingleton(new McpRateLimiter(runtime.McpPermitPerMinute, runtime.McpMaxConcurrent));

        builder.Services.AddDbContext<AppDbContext>(options =>
            options.UseSqlServer(builder.Configuration.GetConnectionString("Default")));

        // AP-224：Redis 读缓存（未配置连接串时退化为进程内缓存；异常时自动降级直查）。
        builder.Services.AddSingleton<IAppCache>(provider => new RedisAppCache(
            provider.GetRequiredService<IOptions<CacheOptions>>().Value,
            provider.GetRequiredService<ILogger<RedisAppCache>>()));
        builder.Services.AddScoped<IPasswordHasher<User>, PasswordHasher<User>>();
        builder.Services.AddScoped<TokenService>();
        // SSO 会话校验结果短缓存，避免每个请求都跨服务调用；容量受控防止内存无界增长。
        builder.Services.AddMemoryCache(options =>
            options.SizeLimit = Math.Max(100, runtime.SsoSessionCacheSizeLimit));
        builder.Services.AddHttpClient();
        builder.Services.AddHttpClient<SsoClient>();
        // AP-217：站点入口清单来自 SSO，服务端做缓存，前端不再写死任何系统地址。
        builder.Services.AddHttpClient<SsoSiteDirectory>();
        // 统一配置所有 HttpClient（含默认与命名/typed client）的超时。
        builder.Services.ConfigureAll<HttpClientFactoryOptions>(options =>
            options.HttpClientActions.Add(client => client.Timeout = externalTimeout));
        builder.Services.AddScoped<SsoSessionValidator>();
        builder.Services.AddSingleton<ApiLogWriter>();
        builder.Services.AddHostedService(provider => provider.GetRequiredService<ApiLogWriter>());
        // AP-346：存储过程 / 视图耗时采集，独立异步落库，不影响现有 API 性能页。
        builder.Services.AddSingleton<DatabaseObjectExecutionLogWriter>();
        builder.Services.AddHostedService(provider => provider.GetRequiredService<DatabaseObjectExecutionLogWriter>());
        builder.Services.AddSingleton<DatabaseObjectExecutionCollector>();
        builder.Services.AddHostedService(provider => provider.GetRequiredService<DatabaseObjectExecutionCollector>());
        // AP-296：API 日志保留期清理（默认 7 天，启动后清理一次，之后每小时一次）。
        builder.Services.AddHostedService<ApiLogRetentionWorker>();
        // AP-214 返工：系统监控每 2 秒采样主机 CPU / 内存 / 网络 / Top 进程并保留历史曲线。
        builder.Services.AddSingleton<AgentPilot.Api.Monitoring.SystemMetricsService>();
        builder.Services.AddHostedService(provider => provider.GetRequiredService<AgentPilot.Api.Monitoring.SystemMetricsService>());
        // AP-164：唯一的定时任务——超时未更新 In Progress issue 自动刷回 To Do（后台每分钟检查开关）。
        builder.Services.AddScoped<StaleIssueAutomationService>();
        // AP-176：通用系统变量表（单表 key/value）读写服务。
        builder.Services.AddScoped<SystemVariableService>();
        // AP-253：界面展示配置持久化（原 localStorage 的全局/个人配置落库）。
        builder.Services.AddScoped<UiSettingsService>();
        builder.Services.AddScoped<ReleaseLogService>();
        // AP-308：业务指标聚合（状态停留时长 / 当前积压 / Agent 成功率与耗时趋势）。
        builder.Services.AddScoped<BusinessMetricsService>();
        builder.Services.AddScoped<AgentActivityLogService>();
        // AP-211：Agent 管理（状态/任务/处理时长、指令队列）。
        builder.Services.AddScoped<AgentManagementService>();
        // AP-261：WorkBuddy 开放平台对接（OAuth 授权 + 本机本地助理下发任务指令）。
        builder.Services.AddScoped<WorkBuddyOpenPlatformService>();
        // AP-296：WorkBuddy 下发改为异步作业（队列单例 + 后台 Worker + 作用域内处理器）。
        builder.Services.AddSingleton<WorkBuddySendJobQueue>();
        builder.Services.AddScoped<WorkBuddySendJobService>();
        builder.Services.AddScoped<WorkBuddySendJobProcessor>();
        builder.Services.AddHostedService<WorkBuddySendWorker>();
        // AP-296：系统告警评估与查询。
        builder.Services.AddScoped<SystemAlertService>();
        builder.Services.AddScoped<SystemAlertQueryService>();
        builder.Services.AddHostedService<SystemAlertWorker>();
        builder.Services.AddHostedService<StaleIssueAutomationWorker>();

        // AP-167：GET JSON 接口统一 ETag / If-None-Match 条件请求（304 无响应体）。
        builder.Services.AddControllers(options => options.Filters.Add(new ConditionalGetFilter())).AddJsonOptions(options =>
                options.JsonSerializerOptions.Converters.Add(new JsonStringEnumConverter()))
            .ConfigureApiBehaviorOptions(options =>
                options.InvalidModelStateResponseFactory = _ =>
                    new BadRequestObjectResult(new { message = "请求参数有误，请检查后重试。" }));

        builder.Services.AddEndpointsApiExplorer();
        builder.Services.AddSwaggerGen();
        // 实体到 DTO 的映射集中配置在 ApiMappingProfile。
        builder.Services.AddAutoMapper(cfg => cfg.AddProfile<ApiMappingProfile>());

        builder.Services.AddResponseCompression(options => options.EnableForHttps = true);
        builder.Services.AddCors(options => options.AddDefaultPolicy(policy =>
            policy.WithOrigins(builder.Configuration.GetSection("Cors:Origins").Get<string[]>() ?? [])
                .AllowAnyHeader()
                .AllowAnyMethod()));
    }

    /// <summary>
    /// AP-251：登录按 TCP 对端 IP 限流（避免 PBKDF2 被当成 CPU DoS 反复触发）统一走
    /// <c>SharedKit.AspNetCore.RateLimiting.AddSharedRateLimiting</c>，配额取本项目的 AgentPilot:LoginPermitPerMinute；
    /// 仅额外保留本项目原有的 429 JSON 提示体。
    /// </summary>
    private static void AddRateLimiting(WebApplicationBuilder builder)
    {
        builder.Services.AddSharedRateLimiting(new SharedRateLimitOptions
        {
            LoginPermitPerMinute = Math.Max(1, builder.Configuration
                .GetSection(AgentPilotOptions.SectionName).Get<AgentPilotOptions>()?.LoginPermitPerMinute
                ?? new AgentPilotOptions().LoginPermitPerMinute)
        });
        builder.Services.AddRateLimiter(options =>
        {
            options.OnRejected = async (context, cancellationToken) =>
            {
                context.HttpContext.Response.StatusCode = StatusCodes.Status429TooManyRequests;
                context.HttpContext.Response.ContentType = "application/json; charset=utf-8";
                await context.HttpContext.Response.WriteAsync(
                    """{"message":"请求过于频繁，请稍后再试。"}""", cancellationToken);
            };
        });
    }

    private static void AddAuthentication(WebApplicationBuilder builder)
    {
        var jwtKey = builder.Configuration["Jwt:Key"]!;

        builder.Services.AddAuthentication(JwtBearerDefaults.AuthenticationScheme)
            .AddJwtBearer(options =>
            {
                options.TokenValidationParameters = new TokenValidationParameters
                {
                    ValidateIssuer = true,
                    ValidIssuer = builder.Configuration["Jwt:Issuer"],
                    ValidateAudience = true,
                    ValidAudience = builder.Configuration["Jwt:Audience"],
                    ValidateIssuerSigningKey = true,
                    IssuerSigningKey = new SymmetricSecurityKey(Encoding.UTF8.GetBytes(jwtKey)),
                    ValidateLifetime = true,
                    ClockSkew = TimeSpan.FromSeconds(30)
                };
                options.Events = new JwtBearerEvents
                {
                    // 富文本里的 <img src> 无法携带 Authorization header，
                    // 因此仅对附件下载接口放行 query string 中的 token。
                    OnMessageReceived = context =>
                    {
                        var path = context.HttpContext.Request.Path.Value ?? string.Empty;
                        if (string.IsNullOrEmpty(context.Token)
                            && path.StartsWith("/api/attachments/", StringComparison.OrdinalIgnoreCase)
                            && path.EndsWith("/download", StringComparison.OrdinalIgnoreCase))
                        {
                            context.Token = context.HttpContext.Request.Query["token"].ToString();
                        }
                        return Task.CompletedTask;
                    },
                    // 改密码后哈希变化，旧 token 立即失效。
                    OnTokenValidated = async context =>
                    {
                        var principal = context.Principal;
                        var idValue = principal?.FindFirst(System.Security.Claims.ClaimTypes.NameIdentifier)?.Value;
                        var stamp = principal?.FindFirst(TokenService.PasswordStampClaim)?.Value;
                        if (!int.TryParse(idValue, out var userId) || string.IsNullOrEmpty(stamp))
                        {
                            context.Fail("Invalid token.");
                            return;
                        }

                        var db = context.HttpContext.RequestServices.GetRequiredService<AppDbContext>();
                        var currentHash = await db.Users.AsNoTracking()
                            .Where(user => user.Id == userId)
                            .Select(user => user.PasswordHash)
                            .SingleOrDefaultAsync();
                        if (currentHash is null
                            || !string.Equals(TokenService.PasswordStamp(currentHash), stamp, StringComparison.Ordinal))
                        {
                            context.Fail("Password has changed; please sign in again.");
                            return;
                        }

                        // SSO 签发的 token 还要看会话是否仍有效：任一系统退出都会撤销它。
                        var ssoSession = principal?.FindFirst(TokenService.SsoSessionClaim)?.Value;
                        if (!string.IsNullOrWhiteSpace(ssoSession))
                        {
                            var validator = context.HttpContext.RequestServices.GetRequiredService<SsoSessionValidator>();
                            if (!await validator.IsActiveAsync(ssoSession, context.HttpContext.RequestAborted))
                                context.Fail("SSO session has ended; please sign in again.");
                        }
                    }
                };
            });
    }

    private static void AddDomainServices(WebApplicationBuilder builder)
    {
        builder.Services.AddScoped<ProjectAccessService>();
        // AP-374：平台管理员判定与全局写接口鉴权。
        builder.Services.AddScoped<PlatformAdminService>();
        builder.Services.AddScoped<ProjectService>();
        builder.Services.AddScoped<WorkflowService>();
        builder.Services.AddScoped<IssueService>();
        builder.Services.AddScoped<CommentService>();
        builder.Services.AddScoped<RelatedIssueService>();
        builder.Services.AddScoped<SprintService>();
        builder.Services.AddScoped<BoardService>();
        builder.Services.AddScoped<DashboardService>();
        builder.Services.AddScoped<ApiPerformanceService>();
        builder.Services.AddScoped<SqlPerformanceService>();
        builder.Services.AddScoped<ApiLogService>();
        // AP-158: MCP 服务端（JSON-RPC 2.0 / Streamable HTTP），工具复用上述领域服务。
        builder.Services.AddScoped<McpService>();
    }
}
