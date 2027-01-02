using System.Globalization;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.Json.Nodes;
using System.Text.Json.Serialization;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>工具调用自身的参数 / 业务错误，转成 MCP isError 结果而不是 JSON-RPC 协议错误。</summary>
/// <remarks>AP-370（CA1032）：异常类型需补齐标准构造函数，便于跨层序列化与内部重抛。</remarks>
public sealed class McpToolException : Exception
{
    public McpToolException() { }

    public McpToolException(string message) : base(message) { }

    public McpToolException(string message, Exception innerException) : base(message, innerException) { }
}

/// <summary>AP-240：MCP 只读工具缓存结果使用的命名类型（匿名类型无法经 JSON 往返反序列化）。</summary>
public sealed record McpProjectRef(string Key, string Name, ProjectRole MyRole);

public sealed record McpWhoAmI(UserDto User, IReadOnlyList<McpProjectRef> Projects);

public sealed record McpPagedIssues(int Total, int Page, int PageSize, IReadOnlyList<IssueSummaryDto> Items);

/// <summary>
/// AP-158: Agent Pilot MCP 服务端核心逻辑（JSON-RPC 2.0，Streamable HTTP）。
/// 只依赖现有领域服务，工具执行身份即当前 JWT 用户，权限与 REST API 完全一致。
/// </summary>
public sealed class McpService(
    AppDbContext db,
    ProjectService projects,
    ProjectAccessService access,
    IssueService issues,
    CommentService comments,
    BoardService board,
    DashboardService dashboard,
    SprintService sprints,
    IAppCache? cache = null,
    AgentActivityLogService? activities = null,
    AgentManagementService? agents = null,
    RelatedIssueService? relatedIssues = null,
    ILogger<McpService>? logger = null,
    PlatformAdminService? platformAdmins = null)
{
    private readonly ILogger<McpService>? _logger = logger;
    private readonly RelatedIssueService _related = relatedIssues ?? new RelatedIssueService(db, access, logger: null, cache: cache);

    /// <summary>AP-240：MCP 只读工具的读缓存 TTL（写操作由 AppDbContext 递增作用域版本号立即失效）。</summary>
    private static readonly TimeSpan ReadCacheTtl = TimeSpan.FromSeconds(8);

    private async Task<T> CachedAsync<T>(
        string scope,
        string key,
        Func<CancellationToken, Task<T>> factory,
        CancellationToken cancellationToken) where T : class
        => cache is null ? await factory(cancellationToken) : await cache.GetOrCreateAsync(scope, key, ReadCacheTtl, factory, cancellationToken);

    private static string ArgsKey(JsonElement args)
        => args.ValueKind == JsonValueKind.Object ? args.GetRawText() : string.Empty;

    public const string ServerName = "agent-pilot";
    public const string ServerVersion = "1.0.0";
    public const string LatestProtocolVersion = "2025-06-18";

    public static readonly string[] SupportedProtocolVersions = ["2025-06-18", "2025-03-26", "2024-11-05"];

    public static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
        Converters = { new JsonStringEnumConverter() }
    };

    private const string Instructions =
        "Agent Pilot MCP 服务：通过工具查看项目、看板、迭代与 issue，创建/更新 issue，移动状态列，追加评论与查看变更历史。" +
        "处理工单时可用 report_agent_activity 登记 Agent 处理日志（项目名称、Agent 名称、起止时间、关联工单与说明），用 list_agent_activities 查询日志。" +
        "Agent 管理：register_agent / heartbeat / report_agent_status 的 agentType 为项目角色（架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent，AP-364），可用 register_agent 登记、heartbeat / report_agent_status 上报在线状态、当前工单/任务与处理时长（AP-281：要求每 5 分钟上报一次工作状态），用 check_agent_heartbeat 检测各 Agent 是否按时上报心跳（最后心跳时间、距上次心跳秒数、是否超时与下次应上报时间），用 list_agents 查看 Agent 状态，用 list_agent_commands 拉取页面下发的开始/结束/指令命令并用 ack_agent_command 确认执行结果。" +
        "AP-384 Agent 配置与防重复领取：用 get_agent_config / list_agent_configs 获取 Agent 显示名称、项目角色与生效提示词（专属提示词优先，否则继承角色默认提示词，Agent 自动按提示词执行任务）；用 create_agent / update_agent / duplicate_agent 配置、修改或复制 Agent；用 list_agent_role_prompts / save_agent_role_prompt 维护各角色默认提示词；用 claim_issue 原子领取「待办」工单（先排除其他 working 且 currentIssueKey 相同的 Agent，再 CAS 移动并上报心跳），避免重复领取。" +
        "相关工单与依赖（AP-362）：用 list_related 查看工单的关联工单与依赖（含方向），用 add_related 建立相关/依赖关系（linkType=Related 或 Dependency），用 remove_related 删除关联；处理工单前可先检查依赖是否已完成。" +
        "所有操作以当前 Bearer JWT 用户身份执行，权限与项目角色（Viewer < Member < Admin）一致。";

    /// <summary>
    /// 处理单条 JSON-RPC 2.0 消息。通知（没有 id 的消息）返回 null，调用方不应输出响应体。
    /// </summary>
    public async Task<JsonObject?> HandleAsync(JsonElement message, int userId, CancellationToken cancellationToken)
    {
        if (message.ValueKind != JsonValueKind.Object)
            return ErrorResponse(null, -32600, "Invalid Request：JSON-RPC 消息必须是对象。");

        var hasId = message.TryGetProperty("id", out var idElement);
        JsonNode? id = hasId && idElement.ValueKind != JsonValueKind.Null
            ? JsonNode.Parse(idElement.GetRawText())
            : null;

        if (!message.TryGetProperty("jsonrpc", out var version) || version.ValueKind != JsonValueKind.String
            || version.GetString() != "2.0")
            return ErrorResponse(id, -32600, "Invalid Request：jsonrpc 必须为 \"2.0\"。");

        if (!message.TryGetProperty("method", out var methodElement) || methodElement.ValueKind != JsonValueKind.String)
            return ErrorResponse(id, -32600, "Invalid Request：缺少 method。");

        var method = methodElement.GetString()!;

        // JSON-RPC 通知没有 id，按规范不返回任何响应。
        if (!hasId)
            return null;

        var hasParams = message.TryGetProperty("params", out var paramsElement)
            && paramsElement.ValueKind == JsonValueKind.Object;

        try
        {
            switch (method)
            {
                case "initialize":
                    return ResultResponse(id, BuildInitializeResult(paramsElement, hasParams));
                case "ping":
                    return ResultResponse(id, new JsonObject());
                case "tools/list":
                    return ResultResponse(id, new JsonObject { ["tools"] = BuildToolDefinitions() });
                case "tools/call":
                    return ResultResponse(id, await CallToolAsync(paramsElement, hasParams, userId, cancellationToken));
                default:
                    return ErrorResponse(id, -32601, $"Method not found：{method}。");
            }
        }
        catch (Exception exception)
        {
            // AP-362：未预期异常记录完整日志，响应中只返回通用错误，避免把内部异常细节直接暴露给调用方。
            _logger?.LogError(exception, "MCP 请求处理异常：method={Method} userId={UserId}", method, userId);
            return ErrorResponse(id, -32603, "Internal error：服务端处理请求时发生异常，请稍后重试或联系管理员。");
        }
    }

    public static JsonObject ErrorResponse(JsonNode? id, int code, string message, object? data = null)
    {
        var error = new JsonObject { ["code"] = code, ["message"] = message };
        if (data is not null)
            error["data"] = JsonSerializer.SerializeToNode(data, JsonOptions);
        return new JsonObject { ["jsonrpc"] = "2.0", ["id"] = id, ["error"] = error };
    }

    private static JsonObject ResultResponse(JsonNode? id, JsonNode? result)
        => new() { ["jsonrpc"] = "2.0", ["id"] = id, ["result"] = result ?? new JsonObject() };

    private static JsonObject BuildInitializeResult(JsonElement paramsElement, bool hasParams)
    {
        var requested = hasParams && paramsElement.TryGetProperty("protocolVersion", out var protocolElement)
            && protocolElement.ValueKind == JsonValueKind.String
            ? protocolElement.GetString()
            : null;
        var negotiated = requested is not null && SupportedProtocolVersions.Contains(requested)
            ? requested
            : LatestProtocolVersion;

        return new JsonObject
        {
            ["protocolVersion"] = negotiated,
            ["capabilities"] = new JsonObject
            {
                ["tools"] = new JsonObject { ["listChanged"] = false }
            },
            ["serverInfo"] = new JsonObject
            {
                ["name"] = ServerName,
                ["title"] = "Agent Pilot MCP",
                ["version"] = ServerVersion
            },
            ["instructions"] = Instructions
        };
    }

    // ---------------- tools ----------------

    private async Task<JsonObject> CallToolAsync(
        JsonElement paramsElement,
        bool hasParams,
        int userId,
        CancellationToken cancellationToken)
    {
        if (!hasParams || !paramsElement.TryGetProperty("name", out var nameElement)
            || nameElement.ValueKind != JsonValueKind.String || string.IsNullOrWhiteSpace(nameElement.GetString()))
            return ToolError("缺少工具名称 name。");

        var name = nameElement.GetString()!.Trim();
        var args = paramsElement.TryGetProperty("arguments", out var argumentsElement)
            && argumentsElement.ValueKind == JsonValueKind.Object
                ? argumentsElement
                : default;

        try
        {
            var payload = await ExecuteToolAsync(name, args, userId, cancellationToken);
            return ToolSuccess(payload);
        }
        catch (DomainException exception)
        {
            return ToolError(exception.Message);
        }
        catch (McpToolException exception)
        {
            return ToolError(exception.Message);
        }
        catch (Exception exception)
        {
            // AP-362：工具异常必须落日志（含工具名与调用用户），同时不向调用方泄露内部异常细节。
            _logger?.LogError(exception, "MCP 工具执行异常：tool={Tool} userId={UserId}", name, userId);
            return ToolError("工具执行失败：服务端内部错误，请稍后重试或联系管理员。");
        }
    }

    private async Task<object?> ExecuteToolAsync(
        string name,
        JsonElement args,
        int userId,
        CancellationToken cancellationToken)
    {
        switch (name)
        {
            case "whoami":
                return await CachedAsync(
                    CacheScopes.Projects,
                    $"mcp:whoami:{userId}",
                    token => WhoAmIAsync(userId, token),
                    cancellationToken);
            case "list_projects":
                return await CachedAsync(
                    CacheScopes.Projects,
                    $"mcp:list_projects:{userId}",
                    token => projects.ListAsync(userId, token),
                    cancellationToken);
            case "get_project":
                {
                    var projectKey = RequireString(args, "projectKey");
                    return await CachedAsync(
                        CacheScopes.Project(projectKey),
                        $"mcp:get_project:{userId}",
                        token => projects.GetAsync(projectKey, userId, token),
                        cancellationToken);
                }
            case "get_board":
                {
                    var projectKey = RequireString(args, "projectKey");
                    var sprintId = GetInt(args, "sprintId");
                    return await CachedAsync(
                        CacheScopes.Project(projectKey),
                        $"mcp:get_board:{userId}:{sprintId?.ToString(CultureInfo.InvariantCulture) ?? "all"}",
                        token => board.GetAsync(projectKey, userId, sprintId, token),
                        cancellationToken);
                }
            case "list_issues":
                {
                    var projectKey = RequireString(args, "projectKey");
                    return await CachedAsync(
                        CacheScopes.Project(projectKey),
                        $"mcp:list_issues:{userId}:{ArgsKey(args)}",
                        token => ListIssuesAsync(args, userId, token),
                        cancellationToken);
                }
            case "get_issue":
                {
                    var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Viewer, cancellationToken);
                    await MarkAgentReadAsync(args, target.IssueId, userId, cancellationToken);
                    return await CachedAsync(
                        CacheScopes.Projects,
                        $"mcp:get_issue:{userId}:{ArgsKey(args)}",
                        token => ResolveIssueAsync(args, userId, token),
                        cancellationToken);
                }
            case "create_issue":
                return await CreateIssueAsync(args, userId, cancellationToken);
            case "update_issue":
                return await UpdateIssueAsync(args, userId, cancellationToken);
            case "move_issue":
                return await MoveIssueAsync(args, userId, cancellationToken);
            case "add_comment":
                return await AddCommentAsync(args, userId, cancellationToken);
            case "list_comments":
                {
                    var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Viewer, cancellationToken);
                    await MarkAgentReadAsync(args, target.IssueId, userId, cancellationToken);
                    return await CachedAsync(
                        CacheScopes.Project(target.ProjectKey),
                        $"mcp:list_comments:{target.IssueId}:{userId}",
                        token => ListCommentsCoreAsync(target.IssueId, userId, token),
                        cancellationToken);
                }
            case "list_sprints":
                {
                    var projectKey = RequireString(args, "projectKey");
                    return await CachedAsync(
                        CacheScopes.Project(projectKey),
                        $"mcp:list_sprints:{userId}",
                        token => ListSprintsCoreAsync(projectKey, userId, token),
                        cancellationToken);
                }
            case "get_dashboard":
                {
                    var projectKey = RequireString(args, "projectKey");
                    return await CachedAsync(
                        CacheScopes.Project(projectKey),
                        $"mcp:dashboard:{userId}",
                        token => dashboard.GetAsync(projectKey, userId, token),
                        cancellationToken);
                }
            case "list_related":
                return await ListRelatedAsync(args, userId, cancellationToken);
            case "add_related":
                return await AddRelatedAsync(args, userId, cancellationToken);
            case "remove_related":
                return await RemoveRelatedAsync(args, userId, cancellationToken);
            case "list_issue_history":
                {
                    var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Viewer, cancellationToken);
                    var page = Math.Max(1, GetInt(args, "page") ?? 1);
                    var pageSize = Math.Clamp(GetInt(args, "pageSize") ?? 20, 1, 100);
                    return await CachedAsync(
                        CacheScopes.Project(target.ProjectKey),
                        $"mcp:issue_history:{target.IssueId}:{userId}:{page}:{pageSize}",
                        token => issues.ListHistoryAsync(target.IssueId, userId, page, pageSize, token),
                        cancellationToken);
                }
            case "get_agent_config":
                return await AgentService.GetConfigAsync(RequireString(args, "name"), cancellationToken);
            case "list_agent_configs":
                return await AgentService.ListConfigsAsync(GetString(args, "search"), cancellationToken);
            case "create_agent":
                // AP-388：Agent 配置表全局共享，写工具必须收口到平台管理员（与 REST 写接口口径一致）。
                await PlatformAdmins.RequirePlatformAdminAsync(userId, cancellationToken);
                return await AgentService.CreateAsync(
                    new CreateAgentRequest(
                        RequireString(args, "name"),
                        GetString(args, "displayName"),
                        GetString(args, "agentType"),
                        GetString(args, "prompt"),
                        GetString(args, "copyFrom")),
                    userId, cancellationToken);
            case "update_agent":
                {
                    await PlatformAdmins.RequirePlatformAdminAsync(userId, cancellationToken);
                    var id = GetInt(args, "id")
                        ?? throw new McpToolException("缺少必填参数 id。");
                    return await AgentService.UpdateAsync(
                        id,
                        new UpdateAgentRequest(
                            GetString(args, "displayName"),
                            GetString(args, "agentType"),
                            GetString(args, "prompt"),
                            GetBool(args, "useRoleDefaultPrompt")),
                        userId, cancellationToken);
                }
            case "duplicate_agent":
                {
                    await PlatformAdmins.RequirePlatformAdminAsync(userId, cancellationToken);
                    var id = GetInt(args, "id")
                        ?? throw new McpToolException("缺少必填参数 id。");
                    return await AgentService.DuplicateAsync(id, RequireString(args, "newName"), userId, cancellationToken);
                }
            case "list_agent_role_prompts":
                return await AgentService.ListRolePromptsAsync(cancellationToken);
            case "save_agent_role_prompt":
                await PlatformAdmins.RequirePlatformAdminAsync(userId, cancellationToken);
                return await AgentService.SaveRolePromptAsync(
                    new SaveAgentRolePromptRequest(RequireString(args, "role"), RequireString(args, "prompt")),
                    cancellationToken);
            case "claim_issue":
                return await ClaimIssueAsync(args, userId, cancellationToken);
            case "report_agent_activity":
                return await ReportAgentActivityAsync(args, userId, cancellationToken);
            case "list_agent_activities":
                return await ListAgentActivitiesAsync(args, cancellationToken);
            case "register_agent":
                return await AgentService.RegisterAsync(
                    new RegisterAgentRequest(
                        RequireString(args, "name"),
                        GetString(args, "agentType"),
                        GetString(args, "displayName"),
                        GetString(args, "prompt")),
                    userId, cancellationToken);
            case "heartbeat":
                return await AgentService.HeartbeatAsync(
                    new HeartbeatRequest(
                        RequireString(args, "name"),
                        GetString(args, "agentType"),
                        GetString(args, "status"),
                        GetString(args, "currentIssueKey"),
                        GetString(args, "currentTask"),
                        GetDate(args, "startedAt"),
                        GetString(args, "displayName"),
                        GetString(args, "prompt")),
                    userId, cancellationToken);
            case "report_agent_status":
                return await AgentService.HeartbeatAsync(
                    new HeartbeatRequest(
                        RequireString(args, "name"),
                        GetString(args, "agentType"),
                        GetString(args, "status"),
                        GetString(args, "currentIssueKey"),
                        GetString(args, "currentTask"),
                        GetDate(args, "startedAt"),
                        GetString(args, "displayName"),
                        GetString(args, "prompt")),
                    userId, cancellationToken);
            case "check_agent_heartbeat":
                return await AgentService.CheckHeartbeatsAsync(GetString(args, "name"), cancellationToken);
            case "list_agents":
                return await AgentService.ListAsync(GetString(args, "search"), cancellationToken);
            case "list_agent_commands":
                return await AgentService.ListCommandsAsync(
                    GetString(args, "agentName"),
                    GetString(args, "status"),
                    GetInt(args, "limit") ?? 50,
                    cancellationToken);
            case "ack_agent_command":
                {
                    var commandId = GetInt(args, "commandId")
                        ?? throw new McpToolException("缺少必填参数 commandId。");
                    return await AgentService.AckCommandAsync(
                        commandId,
                        new AckAgentCommandRequest(GetString(args, "status"), GetString(args, "result")),
                        userId, cancellationToken);
                }
            default:
                throw new McpToolException($"未知工具：{name}。可调用 tools/list 查看可用工具。");
        }
    }

    private AgentManagementService AgentService => agents ?? new AgentManagementService(db);

    /// <summary>AP-388：MCP 写工具与 REST 写接口共用同一平台管理员收口服务。</summary>
    private PlatformAdminService PlatformAdmins => platformAdmins ?? new PlatformAdminService(db);

    private async Task<McpWhoAmI> WhoAmIAsync(int userId, CancellationToken cancellationToken)
    {
        var user = await db.Users.AsNoTracking().SingleOrDefaultAsync(item => item.Id == userId, cancellationToken)
            ?? throw new McpToolException("当前登录用户不存在。");
        var projectList = await projects.ListAsync(userId, cancellationToken);
        return new McpWhoAmI(
            new UserDto(user.Id, user.Email, user.DisplayName, user.AvatarColor),
            projectList.Select(item => new McpProjectRef(item.Key, item.Name, item.MyRole)).ToList());
    }

    private async Task<McpPagedIssues> ListIssuesAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var projectKey = RequireString(args, "projectKey");
        var query = new IssueQuery
        {
            Search = GetString(args, "search"),
            Type = GetEnum<IssueType>(args, "type"),
            Priority = GetEnum<IssuePriority>(args, "priority"),
            ColumnId = GetInt(args, "columnId"),
            SprintId = GetInt(args, "sprintId"),
            AssigneeId = GetInt(args, "assigneeId"),
            Unassigned = GetBool(args, "unassigned"),
            Backlog = GetBool(args, "backlog"),
            Sort = GetString(args, "sort")
        };
        var page = Math.Max(1, GetInt(args, "page") ?? 1);
        var pageSize = Math.Clamp(GetInt(args, "pageSize") ?? 50, 1, 200);
        // AP-240：数据库侧 COUNT + Skip/Take，不再把全部匹配行加载进内存后再切片。
        var (total, items) = await issues.QueryPageAsync(
            projectKey, userId, query, page, pageSize, cancellationToken);
        return new McpPagedIssues(total, page, pageSize, items);
    }

    private async Task<object?> CreateIssueAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var request = new CreateIssueRequest(
            RequireString(args, "title"),
            GetString(args, "description"),
            GetEnum<IssueType>(args, "type"),
            GetEnum<IssuePriority>(args, "priority"),
            GetInt(args, "columnId"),
            GetInt(args, "sprintId"),
            GetInt(args, "assigneeId"),
            GetInt(args, "storyPoints"),
            GetDate(args, "dueDate"),
            GetBool(args, "autoExecute"),
            Has(args, "documentationUrl") ? GetString(args, "documentationUrl") : null,
            Has(args, "requirementDocument") ? GetString(args, "requirementDocument") : null);
        return await issues.CreateAsync(RequireString(args, "projectKey"), userId, request, cancellationToken);
    }

    private async Task<object?> UpdateIssueAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var current = await ResolveIssueAsync(args, userId, cancellationToken);

        // REST 的 PUT 是“全量快照”：未传的字段会被清空。MCP 的 update_issue 是“按需修改”，
        // 因此先从当前 issue 详情补齐未显式传入的字段，再交给 IssueService 做校验与历史记录。
        var title = Has(args, "title") ? GetString(args, "title") : current.Title;
        var description = Has(args, "description") ? GetString(args, "description") : current.Description;
        var type = Has(args, "type") ? GetEnum<IssueType>(args, "type") ?? current.Type : current.Type;
        var priority = Has(args, "priority") ? GetEnum<IssuePriority>(args, "priority") ?? current.Priority : current.Priority;
        var columnId = Has(args, "columnId") ? GetInt(args, "columnId") : current.Column.Id;
        var sprintId = Has(args, "sprintId") ? GetInt(args, "sprintId") : current.SprintId;
        var assigneeId = Has(args, "assigneeId") ? GetInt(args, "assigneeId") : current.Assignee?.Id;
        var storyPoints = Has(args, "storyPoints") ? GetInt(args, "storyPoints") : current.StoryPoints;
        var dueDate = Has(args, "dueDate") ? GetDate(args, "dueDate") : current.DueDate;
        var autoExecute = Has(args, "autoExecute") ? GetBool(args, "autoExecute") ?? current.AutoExecute : current.AutoExecute;
        // AP-345：工单自己的需求/总结文档链接，供 AI 直接写入。
        var documentationUrl = Has(args, "documentationUrl") ? GetString(args, "documentationUrl") : current.DocumentationUrl;
        var requirementDocument = Has(args, "requirementDocument") ? GetString(args, "requirementDocument") : current.RequirementDocument;

        var request = new UpdateIssueRequest(
            title,
            description,
            type,
            priority,
            columnId,
            sprintId,
            assigneeId,
            storyPoints,
            dueDate,
            autoExecute,
            DocumentationUrl: documentationUrl,
            RequirementDocument: requirementDocument);
        return await issues.UpdateAsync(current.Id, userId, request, cancellationToken);
    }

    /// <summary>
    /// AP-384：原子领取「待办」工单。先按心跳排除其他 working 且 currentIssueKey 相同的 Agent，
    /// 再以 expectedFromColumnId CAS 移入「进行中」，成功后上报本 Agent 心跳（working + 当前工单）。
    /// </summary>
    private async Task<object?> ClaimIssueAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var issueKey = RequireString(args, "issueKey");
        var agentName = GetString(args, "name");
        var currentTask = GetString(args, "currentTask");
        var allAgents = await AgentService.ListAsync(null, cancellationToken);
        var conflict = allAgents.FirstOrDefault(item =>
            item.Status == AgentManagementService.StatusWorking
            && string.Equals(item.CurrentIssueKey, issueKey, StringComparison.OrdinalIgnoreCase)
            && (string.IsNullOrWhiteSpace(agentName) || !string.Equals(item.Name, agentName, StringComparison.OrdinalIgnoreCase)));
        if (conflict is not null)
            throw new McpToolException($"工单 {issueKey} 已由 Agent「{conflict.Name}」处理中，不可重复领取。");

        var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Member, cancellationToken);
        var project = await projects.GetAsync(target.ProjectKey, userId, cancellationToken);
        var todo = project.Columns.FirstOrDefault(item => item.Category == ColumnCategory.Todo)
            ?? throw new McpToolException($"项目 {target.ProjectKey} 缺少待办状态列。");
        var inProgress = project.Columns.FirstOrDefault(item => item.Category == ColumnCategory.InProgress)
            ?? throw new McpToolException($"项目 {target.ProjectKey} 缺少进行中状态列。");

        var issue = await issues.MoveAsync(
            target.IssueId, userId,
            new MoveIssueRequest(inProgress.Id, null, todo.Id),
            cancellationToken);
        if (!string.IsNullOrWhiteSpace(agentName))
        {
            await AgentService.HeartbeatAsync(
                new HeartbeatRequest(agentName, null, AgentManagementService.StatusWorking, issueKey, currentTask, DateTime.UtcNow),
                userId, cancellationToken);
        }
        var config = string.IsNullOrWhiteSpace(agentName) ? null : await AgentService.GetConfigAsync(agentName, cancellationToken);
        return new { issue, agentConfig = config };
    }

    private async Task<object?> MoveIssueAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        // AP-240：只需要 issue id 与所属项目 key，轻量定位即可，不再加载完整详情（含评论/附件元数据）。
        var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Member, cancellationToken);
        var issueId = target.IssueId;
        var projectKey = target.ProjectKey;
        var columnId = GetInt(args, "columnId");
        if (columnId is null && Has(args, "columnName"))
        {
            var columnName = GetString(args, "columnName")?.Trim();
            if (!string.IsNullOrWhiteSpace(columnName))
            {
                var project = await projects.GetAsync(projectKey, userId, cancellationToken);
                var match = MatchColumn(project.Columns, columnName);
                if (match is not null)
                    columnId = match.Id;
                else
                {
                    var available = string.Join(" / ", project.Columns.OrderBy(item => item.SortOrder).Select(item => $"{item.Name}(id={item.Id})"));
                    throw new McpToolException($"项目 {projectKey} 不存在状态列「{columnName}」。可用列：{available}。");
                }
            }
        }
        if (columnId is null)
            throw new McpToolException("必须提供 columnId 或 columnName。");

        // AP-213 方案 A：条件移动（CAS）。支持 expectedFromColumnId 或 expectedFrom / expectedFromColumnName 列名。
        var expectedFromColumnId = GetInt(args, "expectedFromColumnId");
        var expectedFromName = (GetString(args, "expectedFrom") ?? GetString(args, "expectedFromColumnName"))?.Trim();
        if (expectedFromColumnId is null && !string.IsNullOrWhiteSpace(expectedFromName))
        {
            var project = await projects.GetAsync(projectKey, userId, cancellationToken);
            var expectedMatch = MatchColumn(project.Columns, expectedFromName);
            if (expectedMatch is null)
            {
                var available = string.Join(" / ", project.Columns.OrderBy(item => item.SortOrder).Select(item => $"{item.Name}(id={item.Id})"));
                throw new McpToolException($"项目 {projectKey} 不存在期望列「{expectedFromName}」。可用列：{available}。");
            }
            expectedFromColumnId = expectedMatch.Id;
        }

        return await issues.MoveAsync(
            issueId, userId,
            new MoveIssueRequest(columnId.Value, GetInt(args, "beforeIssueId"), expectedFromColumnId),
            cancellationToken);
    }

    private async Task<object?> AddCommentAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        // AP-240：评论只需要 issue id，轻量定位后直接写入，避免先 ResolveIssueAsync 加载完整详情。
        var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Member, cancellationToken);
        var body = RequireString(args, "body");
        return await comments.AddAsync(target.IssueId, userId, new AddCommentRequest(body), cancellationToken);
    }

    private async Task MarkAgentReadAsync(
        JsonElement args,
        int issueId,
        int userId,
        CancellationToken cancellationToken)
    {
        // 多 Agent 共用 agent@sso.com 时，调用方应传入唯一 agentName；旧客户端回退到账号显示名。
        var agentName = GetString(args, "agentName");
        if (string.IsNullOrWhiteSpace(agentName))
            agentName = await db.Users.AsNoTracking().Where(user => user.Id == userId)
                .Select(user => user.DisplayName).FirstAsync(cancellationToken);
        await comments.MarkAgentReadAsync(issueId, userId, agentName, cancellationToken);
    }

    private async Task<IReadOnlyList<CommentDto>> ListCommentsCoreAsync(int issueId, int userId, CancellationToken cancellationToken)
        => await comments.ListAsync(issueId, userId, cancellationToken);

    private async Task<IReadOnlyList<SprintDto>> ListSprintsCoreAsync(string projectKey, int userId, CancellationToken cancellationToken)
    {
        var (project, _) = await access.RequireProjectAsync(projectKey, userId, ProjectRole.Viewer, cancellationToken);
        return await sprints.GetSprintsAsync(project, cancellationToken);
    }

    /// <summary>AP-362：MCP 查看工单的关联工单与依赖（Related / Dependency，含方向），权限同 REST（Viewer）。</summary>
    private async Task<object?> ListRelatedAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Viewer, cancellationToken);
        var page = Math.Max(1, GetInt(args, "page") ?? 1);
        var pageSize = Math.Clamp(GetInt(args, "pageSize") ?? RelatedIssueService.DefaultPageSize, 1, RelatedIssueService.MaxPageSize);
        var result = await _related.ListAsync(target.IssueId, userId, page, pageSize, cancellationToken);
        if (result.Total > 0)
        {
            // 关联关系变化与工单详情不同步，命中读缓存后仍需在写操作后由缓存作用域失效兜底。
            _logger?.LogDebug("MCP list_related：issue={IssueId} userId={UserId} total={Total}", target.IssueId, userId, result.Total);
        }
        return result;
    }

    /// <summary>AP-362：MCP 建立关联工单 / 依赖（Member 及以上），linkType 支持 Related / Dependency（含中文「相关 / 依赖」）。</summary>
    private async Task<object?> AddRelatedAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Member, cancellationToken);
        var relatedIssueId = await ResolveRelatedIssueIdAsync(args, userId, cancellationToken);
        var added = await _related.AddAsync(target.IssueId, userId, relatedIssueId, cancellationToken, GetString(args, "linkType"));
        _logger?.LogInformation(
            "Business event: McpIssueRelated {ProjectKey}:{IssueId} -> {RelatedKey} linkType={LinkType} actor={UserId}",
            target.ProjectKey, target.IssueId, added.Key, added.LinkType ?? "Related", userId);
        return added;
    }

    /// <summary>AP-362：MCP 删除关联工单（Member 及以上）；关系不存在时按幂等成功处理。</summary>
    private async Task<object?> RemoveRelatedAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var target = await ResolveIssueTargetAsync(args, userId, ProjectRole.Member, cancellationToken);
        var relatedIssueId = await ResolveRelatedIssueIdAsync(args, userId, cancellationToken);
        await _related.RemoveAsync(target.IssueId, relatedIssueId, userId, cancellationToken);
        return new JsonObject { ["removed"] = true, ["issueId"] = target.IssueId, ["relatedIssueId"] = relatedIssueId };
    }

    /// <summary>把 relatedIssueKey / relatedIssueId 解析为当前用户至少可见（Viewer）的问题 id。</summary>
    private async Task<int> ResolveRelatedIssueIdAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var key = GetString(args, "relatedIssueKey");
        if (!string.IsNullOrWhiteSpace(key))
        {
            var target = await access.RequireIssueTargetAsync(null, key.Trim(), userId, ProjectRole.Viewer, cancellationToken);
            return target.IssueId;
        }
        var id = GetInt(args, "relatedIssueId")
            ?? throw new McpToolException("必须提供 relatedIssueKey（如 AP-1）或 relatedIssueId。");
        var targetById = await access.RequireIssueTargetAsync(id, null, userId, ProjectRole.Viewer, cancellationToken);
        return targetById.IssueId;
    }

    /// <summary>AP-220：登记一条 Agent 处理日志（Agent 名称缺省取当前登录用户显示名）。</summary>
    private async Task<object?> ReportAgentActivityAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var agentName = GetString(args, "agentName");
        if (string.IsNullOrWhiteSpace(agentName))
        {
            agentName = await db.Users.AsNoTracking()
                .Where(user => user.Id == userId)
                .Select(user => user.DisplayName)
                .FirstOrDefaultAsync(cancellationToken) ?? "Agent";
        }
        var startedAt = GetDate(args, "startedAt")
            ?? throw new McpToolException("缺少必填参数 startedAt（ISO 8601 时间，如 2026-12-26T03:00:00Z）。");
        var finishedAt = GetDate(args, "finishedAt")
            ?? throw new McpToolException("缺少必填参数 finishedAt（ISO 8601 时间，如 2026-12-26T03:05:00Z）。");
        var request = new CreateAgentActivityLogRequest(
            RequireString(args, "projectName"),
            agentName,
            GetString(args, "issueKey"),
            startedAt,
            finishedAt,
            GetString(args, "summary"));
        var logs = activities ?? new AgentActivityLogService(db);
        return await logs.AddAsync(request, userId, cancellationToken);
    }

    private async Task<object?> ListAgentActivitiesAsync(JsonElement args, CancellationToken cancellationToken)
    {
        var logs = activities ?? new AgentActivityLogService(db);
        var page = Math.Max(1, GetInt(args, "page") ?? 1);
        var pageSize = Math.Clamp(GetInt(args, "pageSize") ?? 20, 1, 100);
        return await logs.QueryAsync(
            GetString(args, "search"),
            GetString(args, "sortBy"),
            GetString(args, "sortDir"),
            page,
            pageSize,
            cancellationToken);
    }

    /// <summary>AP-240：只用 issueKey / issueId 定位目标（投影 id 与项目 key）并完成成员权限校验。</summary>
    private async Task<(int IssueId, string ProjectKey)> ResolveIssueTargetAsync(
        JsonElement args,
        int userId,
        ProjectRole minimum,
        CancellationToken cancellationToken)
    {
        var key = GetString(args, "issueKey");
        if (!string.IsNullOrWhiteSpace(key))
            return await access.RequireIssueTargetAsync(
                null, key.Trim(), userId, minimum, cancellationToken);

        var id = GetInt(args, "issueId")
            ?? throw new McpToolException("必须提供 issueKey（如 AP-1）或 issueId。");
        return await access.RequireIssueTargetAsync(
            id, null, userId, minimum, cancellationToken);
    }

    /// <summary>按 issueKey（如 AP-1）或 issueId 定位 issue，二者至少提供一个。</summary>
    private async Task<IssueDetailDto> ResolveIssueAsync(JsonElement args, int userId, CancellationToken cancellationToken)
    {
        var key = GetString(args, "issueKey");
        if (!string.IsNullOrWhiteSpace(key))
            return await issues.GetByKeyAsync(key.Trim(), userId, cancellationToken);

        var id = GetInt(args, "issueId");
        if (id is int value)
            return await issues.GetAsync(value, userId, cancellationToken);

        throw new McpToolException("必须提供 issueKey（如 AP-1）或 issueId。");
    }

    // ---------------- tool result ----------------

    private static JsonObject ToolSuccess(object? payload)
    {
        var node = payload is null ? null : JsonSerializer.SerializeToNode(payload, JsonOptions);
        var text = node is null ? "null" : node.ToJsonString(JsonOptions);
        var result = new JsonObject
        {
            ["content"] = new JsonArray
            {
                new JsonObject { ["type"] = "text", ["text"] = text }
            },
            ["isError"] = false
        };
        if (node is not null)
            result["structuredContent"] = node.DeepClone();
        return result;
    }

    private static JsonObject ToolError(string message) => new()
    {
        ["content"] = new JsonArray
        {
            new JsonObject { ["type"] = "text", ["text"] = message }
        },
        ["isError"] = true
    };

    // ---------------- argument helpers ----------------

    private static bool Has(JsonElement args, string name)
        => args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out _);

    /// <summary>
    /// AP-268/AP-303：把列名解析为项目状态列。除精确列名外，还兼容改名前的旧名
    /// （Pending Review / Done → Pending Verification）与常用中文别名，
    /// 避免列改名后存量 Agent 调用直接报「不存在状态列」；别名统一由 <see cref="StatusDictionary"/> 提供。
    /// </summary>
    private static ColumnDto? MatchColumn(IReadOnlyList<ColumnDto> columns, string name)
        => StatusDictionary.MatchColumn(columns, name, item => item.Name, item => item.Category);

    private static bool TryGet(JsonElement args, string name, out JsonElement value)
    {
        if (args.ValueKind == JsonValueKind.Object && args.TryGetProperty(name, out value))
            return true;
        value = default;
        return false;
    }

    private static string? GetString(JsonElement args, string name)
    {
        if (!TryGet(args, name, out var element) || element.ValueKind == JsonValueKind.Null)
            return null;
        return element.ValueKind == JsonValueKind.String ? element.GetString() : element.ToString();
    }

    private static string RequireString(JsonElement args, string name)
    {
        var value = GetString(args, name);
        if (string.IsNullOrWhiteSpace(value))
            throw new McpToolException($"缺少必填参数 {name}。");
        return value.Trim();
    }

    private static int? GetInt(JsonElement args, string name)
    {
        if (!TryGet(args, name, out var element) || element.ValueKind == JsonValueKind.Null)
            return null;
        if (element.ValueKind == JsonValueKind.Number && element.TryGetInt32(out var number))
            return number;
        if (element.ValueKind == JsonValueKind.String && int.TryParse(element.GetString(), NumberStyles.Integer, CultureInfo.InvariantCulture, out number))
            return number;
        throw new McpToolException($"参数 {name} 需要整数。");
    }

    private static bool? GetBool(JsonElement args, string name)
    {
        if (!TryGet(args, name, out var element) || element.ValueKind == JsonValueKind.Null)
            return null;
        if (element.ValueKind is JsonValueKind.True or JsonValueKind.False)
            return element.GetBoolean();
        if (element.ValueKind == JsonValueKind.String && bool.TryParse(element.GetString(), out var parsed))
            return parsed;
        throw new McpToolException($"参数 {name} 需要布尔值 true / false。");
    }

    private static DateTime? GetDate(JsonElement args, string name)
    {
        if (!TryGet(args, name, out var element) || element.ValueKind == JsonValueKind.Null)
            return null;
        var text = element.ValueKind == JsonValueKind.String ? element.GetString() : null;
        if (string.IsNullOrWhiteSpace(text))
            return null;
        if (DateTime.TryParse(text, CultureInfo.InvariantCulture,
                DateTimeStyles.AdjustToUniversal | DateTimeStyles.AssumeUniversal, out var parsed))
            return parsed;
        throw new McpToolException($"参数 {name} 需要日期格式（YYYY-MM-DD）。");
    }

    private static TEnum? GetEnum<TEnum>(JsonElement args, string name) where TEnum : struct, Enum
    {
        if (!TryGet(args, name, out var element) || element.ValueKind == JsonValueKind.Null)
            return null;
        var text = element.ValueKind == JsonValueKind.String ? element.GetString() : element.ToString();
        if (!string.IsNullOrWhiteSpace(text)
            && Enum.TryParse<TEnum>(text.Trim(), ignoreCase: true, out var parsed)
            && Enum.IsDefined(parsed))
            return parsed;
        throw new McpToolException(
            $"参数 {name} 取值无效：{text}。可选值：{string.Join(" / ", Enum.GetNames<TEnum>())}。");
    }

    // ---------------- tool definitions ----------------

    private static JsonObject Prop(string type, string description, params string[] enumValues)
    {
        var property = new JsonObject { ["type"] = type, ["description"] = description };
        if (enumValues.Length > 0)
        {
            var values = new JsonArray();
            foreach (var value in enumValues) values.Add(value);
            property["enum"] = values;
        }
        return property;
    }

    private static JsonObject IssueRefProperties(JsonObject into)
    {
        into["issueKey"] = Prop("string", "问题编号（如 AP-1），与 issueId 二选一。");
        into["issueId"] = Prop("integer", "问题数据库 id，与 issueKey 二选一。");
        return into;
    }

    private static JsonObject Tool(string name, string description, JsonObject properties, params string[] required)
    {
        var schema = new JsonObject
        {
            ["type"] = "object",
            ["properties"] = properties,
            ["additionalProperties"] = false
        };
        if (required.Length > 0)
        {
            var requiredArray = new JsonArray();
            foreach (var item in required) requiredArray.Add(item);
            schema["required"] = requiredArray;
        }
        return new JsonObject { ["name"] = name, ["description"] = description, ["inputSchema"] = schema };
    }

    private static JsonArray BuildToolDefinitions()
    {
        // AP-370（IDE0028）：使用集合表达式初始化。
        JsonArray tools = [];

        tools.Add(Tool(
            "whoami",
            "查看当前 MCP 登录身份（用户 id / 邮箱 / 显示名）以及可访问的项目列表。",
            new JsonObject()));

        tools.Add(Tool(
            "list_projects",
            "列出当前用户可见的所有项目（含 key、名称、描述、我的角色与各状态数量统计）。",
            new JsonObject()));

        tools.Add(Tool(
            "get_project",
            "查看单个项目详情：工作流列（含列 id）、成员列表与我的角色。",
            new JsonObject { ["projectKey"] = Prop("string", "项目标识，如 AP。") },
            "projectKey"));

        tools.Add(Tool(
            "get_board",
            "查看项目看板：按工作流列分组的 issue 卡片，可附带迭代信息与进行中的迭代。",
            new JsonObject
            {
                ["projectKey"] = Prop("string", "项目标识，如 AP。"),
                ["sprintId"] = Prop("integer", "可选，只看某个迭代内的 issue。")
            },
            "projectKey"));

        tools.Add(Tool(
            "list_issues",
            "按条件查询项目 issue 列表，支持搜索标题/描述/评论与按类型、优先级、状态列、迭代、负责人筛选及排序分页。",
            new JsonObject
            {
                ["projectKey"] = Prop("string", "项目标识，如 AP。"),
                ["search"] = Prop("string", "可选，关键词，匹配标题、描述与评论。"),
                ["type"] = Prop("string", "可选，问题类型。", "Task", "Bug", "Story", "Epic", "SubTask"),
                ["priority"] = Prop("string", "可选，优先级。", "Lowest", "Low", "Medium", "High", "Highest"),
                ["columnId"] = Prop("integer", "可选，状态列 id。"),
                ["sprintId"] = Prop("integer", "可选，迭代 id。"),
                ["assigneeId"] = Prop("integer", "可选，负责人用户 id。"),
                ["unassigned"] = Prop("boolean", "可选，true 时只看未分配的问题。"),
                ["backlog"] = Prop("boolean", "可选，true 时只看未进入迭代的 Backlog 问题。"),
                ["sort"] = Prop("string", "可选，排序方式：rank（默认）/ updated / created / priority。"),
                ["page"] = Prop("integer", "可选，页码，从 1 开始，默认 1。"),
                ["pageSize"] = Prop("integer", "可选，每页条数，默认 50，最大 200。")
            },
            "projectKey"));

        tools.Add(Tool(
            "get_issue",
            "按 issueKey 或 issueId 查看问题详情（含描述、状态列、负责人、评论与附件）。Agent 调用时建议传 agentName，服务端会登记评论已读。",
            IssueRefProperties(new JsonObject
            {
                ["agentName"] = Prop("string", "可选，当前 Agent 唯一名称；传入后登记评论已读，缺省使用账号显示名。")
            })));

        tools.Add(Tool(
            "create_issue",
            "在指定项目创建 issue。标题必填，其余字段可选；默认进入项目默认列（通常是 To Do/Draft）。",
            new JsonObject
            {
                ["projectKey"] = Prop("string", "项目标识，如 AP。"),
                ["title"] = Prop("string", "问题标题（必填，最多 255 字符）。"),
                ["description"] = Prop("string", "可选，问题描述（支持 HTML 富文本）。"),
                ["type"] = Prop("string", "可选，问题类型，默认 Task。", "Task", "Bug", "Story", "Epic", "SubTask"),
                ["priority"] = Prop("string", "可选，优先级，默认 Medium。", "Lowest", "Low", "Medium", "High", "Highest"),
                ["columnId"] = Prop("integer", "可选，初始状态列 id（见 get_project）。"),
                ["sprintId"] = Prop("integer", "可选，所属迭代 id（见 list_sprints）。"),
                ["assigneeId"] = Prop("integer", "可选，负责人用户 id。"),
                ["storyPoints"] = Prop("integer", "可选，故事点。"),
                ["dueDate"] = Prop("string", "可选，截止日期（YYYY-MM-DD）。"),
                ["autoExecute"] = Prop("boolean", "可选，是否允许 Agent 自动执行（autoExecute），默认 true。"),
                ["documentationUrl"] = Prop("string", "可选，工单自己的需求/总结文档链接（HTTP/HTTPS，最多 2000 字符）。"),
                ["requirementDocument"] = Prop("string", "可选，工单自己的需求文档正文（默认空，最多 20000 字符）。")
            },
            "projectKey", "title"));

        tools.Add(Tool(
            "update_issue",
            "按需修改 issue 字段（标题、描述、类型、优先级、状态列、迭代、负责人、故事点、截止日期、autoExecute、需求/总结文档链接）。只更新显式传入的字段。",
            IssueRefProperties(new JsonObject
            {
                ["title"] = Prop("string", "新标题。"),
                ["description"] = Prop("string", "新描述（HTML）。"),
                ["type"] = Prop("string", "问题类型。", "Task", "Bug", "Story", "Epic", "SubTask"),
                ["priority"] = Prop("string", "优先级。", "Lowest", "Low", "Medium", "High", "Highest"),
                ["columnId"] = Prop("integer", "目标状态列 id（见 get_project）。"),
                ["sprintId"] = Prop("integer", "迭代 id；显式传 null 表示移出迭代。"),
                ["assigneeId"] = Prop("integer", "负责人用户 id；显式传 null 表示取消分配。"),
                ["storyPoints"] = Prop("integer", "故事点；显式传 null 表示清空。"),
                ["dueDate"] = Prop("string", "截止日期（YYYY-MM-DD）；显式传 null 表示清空。"),
                ["autoExecute"] = Prop("boolean", "是否允许 Agent 自动执行。"),
                ["documentationUrl"] = Prop("string", "工单自己的需求/总结文档链接（HTTP/HTTPS，最多 2000 字符）；显式传空字符串表示清空。"),
                ["requirementDocument"] = Prop("string", "工单自己的需求文档正文；显式传空字符串表示清空。")
            })));

        tools.Add(Tool(
            "move_issue",
            "把 issue 移动到指定状态列（看板拖拽），可用 columnId 或 columnName 指定目标列，可选 beforeIssueId 调整列内顺序。AP-213：Agent 领取工单时建议传 expectedFromColumnId（或 expectedFrom 列名）做条件移动（CAS），仅当工单当前仍在期望列时才移动，否则返回冲突错误，防止多 Agent 抢同一工单。",
            IssueRefProperties(new JsonObject
            {
                ["columnId"] = Prop("integer", "目标状态列 id（与 columnName 二选一）。"),
                ["columnName"] = Prop("string", "目标状态列名称，如 Todo / In Progress / Waiting Reply / Pending Release / Testing / Pending Verification / Closed（与 columnId 二选一；旧列名 Pending Review、Done 仍兼容，自动按待验收列解析；中文别名「待回复 / 等待回复」按 Waiting Reply 列解析，中文别名「待测试 / 测试中」按 Testing 列解析）。"),
                ["beforeIssueId"] = Prop("integer", "可选，插入到该 issue 之前；不传则放到列尾。"),
                ["expectedFromColumnId"] = Prop("integer", "可选，期望的当前状态列 id（条件移动 CAS）：仅当工单当前仍在该列时才执行移动，否则返回冲突错误。"),
                ["expectedFrom"] = Prop("string", "可选，期望的当前状态列名称（如 Todo）；与 expectedFromColumnId 二选一。")
            })));

        tools.Add(Tool(
            "add_comment",
            "在 issue 下追加一条评论（支持 HTML 富文本）。",
            IssueRefProperties(new JsonObject
            {
                ["body"] = Prop("string", "评论正文（必填，最多 4000 字符）。")
            }),
            "body"));

        tools.Add(Tool(
            "list_comments",
            "查看 issue 的全部评论（按时间升序）。Agent 调用时建议传 agentName，服务端会登记评论已读。",
            IssueRefProperties(new JsonObject
            {
                ["agentName"] = Prop("string", "可选，当前 Agent 唯一名称；传入后登记评论已读，缺省使用账号显示名。")
            })));

        tools.Add(Tool(
            "list_sprints",
            "列出项目的迭代（Sprint）及其状态、起止日期与完成度统计。",
            new JsonObject { ["projectKey"] = Prop("string", "项目标识，如 AP。") },
            "projectKey"));

        tools.Add(Tool(
            "get_dashboard",
            "查看项目仪表盘统计：按状态/类型/优先级/负责人分布、迭代进度与趋势。",
            new JsonObject { ["projectKey"] = Prop("string", "项目标识，如 AP。") },
            "projectKey"));

        tools.Add(Tool(
            "list_related",
            "AP-362：查看工单的关联工单与依赖（分页）。返回每项的 linkType（Related / Dependency）与 linkDirection（Outgoing=本工单依赖对方 / Incoming=对方依赖本工单）。",
            IssueRefProperties(new JsonObject
            {
                ["page"] = Prop("integer", "可选，页码，默认 1。"),
                ["pageSize"] = Prop("integer", "可选，每页条数，默认 5，最大 50。")
            })));

        tools.Add(Tool(
            "add_related",
            "AP-362：为工单建立关联工单或依赖关系（需要项目 Member 及以上权限）。linkType=Related（相关，双向）或 Dependency（依赖：本工单依赖对方，单向）；缺省 Related。",
            IssueRefProperties(new JsonObject
            {
                ["relatedIssueKey"] = Prop("string", "对方工单编号（如 AP-1），与 relatedIssueId 二选一。"),
                ["relatedIssueId"] = Prop("integer", "对方工单数据库 id，与 relatedIssueKey 二选一。"),
                ["linkType"] = Prop("string", "关联类型：Related（相关，默认）/ Dependency（本工单依赖对方）。", "Related", "Dependency", "相关", "依赖")
            })));

        tools.Add(Tool(
            "remove_related",
            "AP-362：删除工单与对方工单的关联 / 依赖关系（需要项目 Member 及以上权限）；关系不存在时幂等成功。",
            IssueRefProperties(new JsonObject
            {
                ["relatedIssueKey"] = Prop("string", "对方工单编号（如 AP-1），与 relatedIssueId 二选一。"),
                ["relatedIssueId"] = Prop("integer", "对方工单数据库 id，与 relatedIssueKey 二选一。")
            })));

        tools.Add(Tool(
            "list_issue_history",
            "查看 issue 的字段变更历史（分页，最新在前）。",
            IssueRefProperties(new JsonObject
            {
                ["page"] = Prop("integer", "可选，页码，默认 1。"),
                ["pageSize"] = Prop("integer", "可选，每页条数，默认 20，最大 100。")
            })));

        tools.Add(Tool(
            "get_agent_config",
            "AP-384：按 Agent 名称获取配置与生效提示词（显示名称、项目角色、专属或角色默认提示词、实时状态），Agent 自动据此执行任务。",
            new JsonObject
            {
                ["name"] = Prop("string", "Agent 名称（必填）。")
            },
            "name"));

        tools.Add(Tool(
            "list_agent_configs",
            "AP-384：查询全部 Agent 配置与生效提示词，可按名称/角色/工单搜索。",
            new JsonObject
            {
                ["search"] = Prop("string", "可选，关键词。")
            }));

        tools.Add(Tool(
            "create_agent",
            "AP-384：新增 Agent 配置（显示名称、项目角色、提示词）；传 copyFrom 时复制已有 Agent 的角色与提示词。AP-388：仅平台管理员可调用。",
            new JsonObject
            {
                ["name"] = Prop("string", "唯一 Agent 名称（必填）。"),
                ["displayName"] = Prop("string", "可选，页面显示名称；缺省取名称或来源 Agent 副本名。"),
                ["agentType"] = Prop("string", "可选，项目角色。", AgentProjectRoles.All),
                ["prompt"] = Prop("string", "可选，专属提示词；为空时自动继承角色默认提示词。"),
                ["copyFrom"] = Prop("string", "可选，复制来源 Agent 名称。")
            },
            "name"));

        tools.Add(Tool(
            "update_agent",
            "AP-384：修改 Agent 显示名称、项目角色与提示词；useRoleDefaultPrompt=true 时清空专属提示词并继承角色默认提示词。AP-388：仅平台管理员可调用。",
            new JsonObject
            {
                ["id"] = Prop("integer", "Agent id（必填）。"),
                ["displayName"] = Prop("string", "可选，显示名称。"),
                ["agentType"] = Prop("string", "可选，项目角色。", AgentProjectRoles.All),
                ["prompt"] = Prop("string", "可选，专属提示词（最多 4000 字符）。"),
                ["useRoleDefaultPrompt"] = Prop("boolean", "可选，是否切回角色默认提示词。")
            },
            "id"));

        tools.Add(Tool(
            "duplicate_agent",
            "AP-384：复制已有 Agent 新增配置（复制角色、显示名称与提示词）。AP-388：仅平台管理员可调用。",
            new JsonObject
            {
                ["id"] = Prop("integer", "来源 Agent id（必填）。"),
                ["newName"] = Prop("string", "新 Agent 唯一名称（必填）。")
            },
            "id", "newName"));

        tools.Add(Tool(
            "list_agent_role_prompts",
            "AP-384：查看各项目角色的默认提示词（未落库时返回内置默认）。",
            new JsonObject()));

        tools.Add(Tool(
            "save_agent_role_prompt",
            "AP-384：保存项目角色的默认提示词；Agent 未配置专属提示词时自动继承。AP-388：仅平台管理员可调用。",
            new JsonObject
            {
                ["role"] = Prop("string", "项目角色（必填）。", AgentProjectRoles.All),
                ["prompt"] = Prop("string", "默认提示词（必填，最多 4000 字符）。")
            },
            "role", "prompt"));

        tools.Add(Tool(
            "claim_issue",
            "AP-384：原子领取「待办」工单，先排除其他 working 且 currentIssueKey 相同的 Agent，再以 CAS 移入「进行中」并上报心跳，避免重复领取。",
            new JsonObject
            {
                ["issueKey"] = Prop("string", "工单编号（必填，如 AP-384）。"),
                ["name"] = Prop("string", "可选，领取 Agent 名称；传入后同步上报 working 心跳并返回生效提示词。"),
                ["currentTask"] = Prop("string", "可选，当前任务描述。")
            },
            "issueKey"));

        tools.Add(Tool(
            "report_agent_activity",
            "AP-220：登记一条 Agent 处理日志（项目名称、Agent 名称、开始/结束时间、关联工单与处理说明），供全局设置「Agent 处理日志」查看。",
            new JsonObject
            {
                ["projectName"] = Prop("string", "项目名称（必填，如 Agent Pilot）。"),
                ["agentName"] = Prop("string", "Agent 名称，如 Work Buddy；缺省取当前登录用户显示名。"),
                ["issueKey"] = Prop("string", "可选，关联工单编号（如 AP-220）。"),
                ["startedAt"] = Prop("string", "开始时间（必填，ISO 8601，如 2026-12-26T03:00:00Z）。"),
                ["finishedAt"] = Prop("string", "结束时间（必填，ISO 8601，如 2026-12-26T03:05:00Z）。"),
                ["summary"] = Prop("string", "可选，处理说明 / 结果摘要（最多 1000 字符）。")
            },
            "projectName", "startedAt", "finishedAt"));

        tools.Add(Tool(
            "list_agent_activities",
            "AP-220：查询 Agent 处理日志，支持关键词搜索（项目名称 / Agent 名称 / 关联工单 / 处理说明）、排序与分页。",
            new JsonObject
            {
                ["search"] = Prop("string", "可选，关键词。"),
                ["sortBy"] = Prop("string", "可选，排序字段：processedAt（默认）/ agentName / projectName / startedAt / finishedAt。"),
                ["sortDir"] = Prop("string", "可选，排序方向：desc（默认）/ asc。"),
                ["page"] = Prop("integer", "可选，页码，默认 1。"),
                ["pageSize"] = Prop("integer", "可选，每页条数，默认 20，最大 100。")
            }));

        tools.Add(Tool(
            "register_agent",
            "AP-211：登记一个 Agent（已存在则刷新心跳与项目角色），返回 Agent 状态与处理时长。AP-364：agentType 为项目角色白名单（架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent）。",
            new JsonObject
            {
                ["name"] = Prop("string", "Agent 名称（必填，如 Work Buddy）。"),
                ["agentType"] = Prop("string", "可选，Agent 项目角色（如 开发 Agent / 架构评审 Agent / Release Agent / 测试 Agent）；不再使用 WorkBuddy / General / AI 等运行端类型，非法值会被拒绝。", AgentProjectRoles.All)
            },
            "name"));

        tools.Add(Tool(
            "heartbeat",
            "AP-211 / AP-281：Agent 心跳上报（保持在线），要求每 5 分钟上报一次工作状态；可选同时更新当前状态、正在处理的工单与任务。",
            new JsonObject
            {
                ["name"] = Prop("string", "Agent 名称（必填）。"),
                ["agentType"] = Prop("string", "可选，Agent 项目角色（如 开发 Agent / 架构评审 Agent / Release Agent / 测试 Agent）；非法值会被拒绝。", AgentProjectRoles.All),
                ["status"] = Prop("string", "可选，状态：idle / working / stopped。", "idle", "working", "stopped"),
                ["currentIssueKey"] = Prop("string", "可选，当前处理的工单编号（如 AP-211）。"),
                ["currentTask"] = Prop("string", "可选，当前任务描述。"),
                ["startedAt"] = Prop("string", "可选，当前任务开始时间（ISO 8601）；不传时首次进入 working 以当前时间计。")
            },
            "name"));

        tools.Add(Tool(
            "report_agent_status",
            "AP-211 / AP-281：上报 Agent 状态与当前处理任务（idle / working / stopped + 当前工单/任务/开始时间），页面据此展示状态与处理时长；要求每 5 分钟上报一次工作状态。",
            new JsonObject
            {
                ["name"] = Prop("string", "Agent 名称（必填）。"),
                ["agentType"] = Prop("string", "可选，Agent 项目角色（如 开发 Agent / 架构评审 Agent / Release Agent / 测试 Agent）；非法值会被拒绝。", AgentProjectRoles.All),
                ["status"] = Prop("string", "状态：idle / working / stopped；不传且带工单或任务时视为 working。", "idle", "working", "stopped"),
                ["currentIssueKey"] = Prop("string", "当前处理的工单编号（如 AP-211）。"),
                ["currentTask"] = Prop("string", "当前任务描述。"),
                ["startedAt"] = Prop("string", "当前任务开始时间（ISO 8601）。")
            },
            "name"));

        tools.Add(Tool(
            "check_agent_heartbeat",
            "AP-281：心跳检测接口：检查 Agent 是否按每 5 分钟一次上报工作状态，返回最后心跳时间、距上次心跳秒数、下次应上报时间、是否心跳超时（>5 分钟未上报）与已超时秒数；不传 name 时检测全部 Agent。",
            new JsonObject
            {
                ["name"] = Prop("string", "可选，Agent 名称（如 Work Buddy）；不传检测全部 Agent。")
            }));

        tools.Add(Tool(
            "list_agents",
            "AP-211：查看所有 Agent 的实时状态（在线/工作中/空闲/离线/已停止）、项目角色、当前工单与任务、已处理时长与待处理指令数。",
            new JsonObject
            {
                ["search"] = Prop("string", "可选，按名称 / 项目角色 / 当前工单 / 任务搜索。")
            }));

        tools.Add(Tool(
            "list_agent_commands",
            "AP-211：拉取页面下发给 Agent 的指令（开始工作 / 结束工作 / 发送指令），可按 Agent 名称与状态过滤，返回最新在前。",
            new JsonObject
            {
                ["agentName"] = Prop("string", "可选，只看某个 Agent 的指令。"),
                ["status"] = Prop("string", "可选，按状态过滤：pending / delivered / done / failed。", "pending", "delivered", "done", "failed"),
                ["limit"] = Prop("integer", "可选，最多返回条数，默认 50，最大 200。")
            }));

        tools.Add(Tool(
            "ack_agent_command",
            "AP-211：确认（领取 / 完成 / 失败）一条指令并写回执行结果；done 时开始指令恢复 Agent 为空闲、结束指令置为已停止。",
            new JsonObject
            {
                ["commandId"] = Prop("integer", "指令 id（必填，来自 list_agent_commands）。"),
                ["status"] = Prop("string", "确认状态，默认 done：delivered / done / failed。", "delivered", "done", "failed"),
                ["result"] = Prop("string", "可选，执行结果 / 失败原因（最多 1000 字符）。")
            },
            "commandId"));

        return tools;
    }
}
