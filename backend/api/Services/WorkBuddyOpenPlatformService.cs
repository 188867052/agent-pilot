using System.Net;
using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
using System.Text.RegularExpressions;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-261：WorkBuddy 开放平台对接服务。
/// OAuth 2.1 授权码流程获取 access_token / refresh_token，再通过本地助理 Open API
/// （GET /openapi/v2/localassistant、POST /openapi/v2/localassistant/message）向用户本机 WorkBuddy 下发任务指令。
/// 凭据与令牌只保存在服务端 WorkBuddyIntegrations 单行表，对外 DTO 不回传 client_secret / token。
/// </summary>
public sealed class WorkBuddyOpenPlatformService(
    AppDbContext db,
    IHttpClientFactory httpClientFactory,
    IConfiguration configuration,
    IssueService issueService,
    CommentService commentService)
{
    public const int SingletonId = 1;
    public const string RequiredScope = "user.localassistant.invokable user.localassistant.readable";
    public const string DefaultAgentName = "Work Buddy";
    public const string DefaultBaseUrl = "https://www.workbuddy.cn";
    public const string CallbackPath = "/api/workbuddy/callback";
    public const string LocalActionsPath = "/api/workbuddy/local-actions";
    private const int MaxInstructionLength = 1000;
    private const int MaxContextIssues = 3;
    private const int MaxDescriptionChars = 2500;
    private const int MaxIssueCommentChars = 300;
    private const int MaxIssueComments = 3;
    private const int MaxPromptChars = 12000;
    // 本机 CLI 任务常跑几十秒到几分钟；全局 externalTimeout 只有 10 秒，这里单独放宽。
    private const int LocalTaskTimeoutSeconds = 580;
    private const string LocalTaskTimeoutFailure = "本机任务执行超时未返回";
    private static readonly Regex IssueKeyPattern = new(
        @"(?<![A-Za-z0-9])([A-Z][A-Z0-9]{1,9}-\d{1,6})(?![0-9])",
        RegexOptions.Compiled | RegexOptions.CultureInvariant);
    private static readonly TimeSpan TokenRefreshSkew = TimeSpan.FromSeconds(60);
    private static readonly TimeSpan AuthorizeStateLifetime = TimeSpan.FromMinutes(10);
    private static readonly JsonSerializerOptions JsonOptions = new(JsonSerializerDefaults.Web)
    {
        // 任务指令按原文 UTF-8 发送（中文不转成 \uXXXX 转义）。
        Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping,
    };

    private string BaseUrl => (configuration["WorkBuddy:BaseUrl"] ?? DefaultBaseUrl).TrimEnd('/');

    public async Task<WorkBuddyConfigDto> GetConfigAsync(string defaultRedirectUri, CancellationToken cancellationToken)
    {
        var row = await db.WorkBuddyIntegrations.AsNoTracking()
            .SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        bool? online = null;
        var lastError = row?.LastError;
        if (row is not null && !string.IsNullOrWhiteSpace(row.AccessToken))
        {
            try
            {
                online = await QueryOnlineAsync(row, cancellationToken);
                if (lastError is not null || row.LastError is not null)
                {
                    await ClearErrorAsync(cancellationToken);
                    lastError = null;
                }
            }
            catch (DomainException exception)
            {
                lastError = exception.Message;
            }
            catch (Exception)
            {
                lastError = "查询本机 WorkBuddy 在线状态失败，请稍后重试。";
            }
        }
        var localOnline = await ProbeLocalAsync(row, cancellationToken);
        return ToConfigDto(row, defaultRedirectUri, online, lastError, localOnline);
    }

    public async Task<WorkBuddyConfigDto> SaveConfigAsync(
        SaveWorkBuddyConfigRequest request,
        string defaultRedirectUri,
        CancellationToken cancellationToken)
    {
        var row = await db.WorkBuddyIntegrations.SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        var now = DateTime.UtcNow;
        if (row is null)
        {
            row = new WorkBuddyIntegration { Id = SingletonId, UpdatedAtUtc = now };
            db.WorkBuddyIntegrations.Add(row);
        }

        var clientId = (request.ClientId ?? string.Empty).Trim();
        var clientSecret = (request.ClientSecret ?? string.Empty).Trim();
        if (clientId.Length > 200) throw new DomainException("Client ID 最多 200 个字符。");
        if (clientSecret.Length > 500) throw new DomainException("Client Secret 最多 500 个字符。");

        var localApiBaseUrl = (request.LocalApiBaseUrl ?? string.Empty).Trim().TrimEnd('/');
        var localApiToken = (request.LocalApiToken ?? string.Empty).Trim();
        if (localApiBaseUrl.Length > 500) throw new DomainException("本机任务 API 地址最多 500 个字符。");
        if (localApiToken.Length > 500) throw new DomainException("本机任务 API 令牌最多 500 个字符。");
        if (localApiBaseUrl.Length > 0
            && (!Uri.TryCreate(localApiBaseUrl, UriKind.Absolute, out var parsedLocal)
                || (parsedLocal.Scheme != Uri.UriSchemeHttp && parsedLocal.Scheme != Uri.UriSchemeHttps)))
            throw new DomainException("本机任务 API 地址必须是 http/https 开头的完整 URL，例如 http://122.51.32.81:18990。");

        var localConfigured = localApiBaseUrl.Length > 0
            || !string.IsNullOrWhiteSpace(row.LocalApiBaseUrl);
        if (clientId.Length == 0 && !localConfigured)
            throw new DomainException("请填写 WorkBuddy 开放平台的 Client ID，或填写本机任务 API 地址（frp 入口）。");
        if (clientId.Length > 0 && clientSecret.Length == 0 && string.IsNullOrWhiteSpace(row.ClientSecret))
            throw new DomainException("请填写 WorkBuddy 开放平台的 Client Secret。");

        var redirectUri = (request.RedirectUri ?? string.Empty).Trim();
        if (redirectUri.Length == 0) redirectUri = row.RedirectUri.Length > 0 ? row.RedirectUri : defaultRedirectUri;
        if (redirectUri.Length > 500) throw new DomainException("回调地址最多 500 个字符。");
        if (!Uri.TryCreate(redirectUri, UriKind.Absolute, out var parsed)
            || (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps))
            throw new DomainException("回调地址必须是 http/https 开头的完整 URL，例如 https://agentpilot.ink/api/workbuddy/callback。");

        var credentialsChanged = !string.Equals(row.ClientId, clientId, StringComparison.Ordinal)
            || (clientSecret.Length > 0 && !string.Equals(row.ClientSecret, clientSecret, StringComparison.Ordinal));

        row.ClientId = clientId;
        if (clientSecret.Length > 0) row.ClientSecret = clientSecret;
        row.RedirectUri = redirectUri;
        if (localApiBaseUrl.Length > 0) row.LocalApiBaseUrl = localApiBaseUrl;
        if (localApiToken.Length > 0) row.LocalApiToken = localApiToken;
        if (credentialsChanged)
        {
            // 应用凭据变化后旧令牌失效，需要重新授权。
            row.AccessToken = null;
            row.RefreshToken = null;
            row.TokenExpiresAtUtc = null;
            row.OpenId = null;
            row.OAuthState = null;
            row.OAuthStateExpiresAtUtc = null;
        }
        row.LastError = null;
        row.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);
        return ToConfigDto(row, defaultRedirectUri, online: null, lastError: null, localOnline: await ProbeLocalAsync(row, cancellationToken));
    }

    public async Task<WorkBuddyAuthorizeUrlDto> CreateAuthorizeUrlAsync(
        string defaultRedirectUri,
        CancellationToken cancellationToken)
    {
        var row = await EnsureConfigAsync(defaultRedirectUri, cancellationToken);
        var state = Convert.ToHexString(RandomNumberGenerator.GetBytes(16)).ToLowerInvariant();
        row.OAuthState = state;
        row.OAuthStateExpiresAtUtc = DateTime.UtcNow.Add(AuthorizeStateLifetime);
        row.LastError = null;
        row.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        var query = string.Join("&", [
            "response_type=code",
            "client_id=" + Uri.EscapeDataString(row.ClientId),
            "redirect_uri=" + Uri.EscapeDataString(row.RedirectUri),
            "scope=" + Uri.EscapeDataString(RequiredScope),
            "state=" + state,
        ]);
        return new WorkBuddyAuthorizeUrlDto($"{BaseUrl}/openapi/v2/authorize?{query}", state);
    }

    public async Task<(bool Success, string Message)> HandleCallbackAsync(
        string? code,
        string? state,
        string? error,
        string? errorDescription,
        CancellationToken cancellationToken)
    {
        var row = await db.WorkBuddyIntegrations.SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        if (row is null || string.IsNullOrWhiteSpace(row.ClientId) || string.IsNullOrWhiteSpace(row.ClientSecret))
            return (false, "尚未保存 WorkBuddy 应用配置，请先在「设置 → Agent 管理 → WorkBuddy 本机任务」填写 Client ID 与 Client Secret。");

        var now = DateTime.UtcNow;
        if (!string.IsNullOrWhiteSpace(error))
        {
            var reason = string.IsNullOrWhiteSpace(errorDescription) ? error : $"{error}: {errorDescription}";
            await SaveCallbackFailureAsync(row, $"WorkBuddy 授权被拒绝或失败：{reason}", now, cancellationToken);
            return (false, row.LastError!);
        }
        if (string.IsNullOrWhiteSpace(code))
            return (false, "授权回调缺少 code 参数，请重新点击「前往授权」。");
        if (string.IsNullOrWhiteSpace(state) || string.IsNullOrWhiteSpace(row.OAuthState)
            || !string.Equals(row.OAuthState, state, StringComparison.Ordinal)
            || row.OAuthStateExpiresAtUtc is null || row.OAuthStateExpiresAtUtc < now)
        {
            return (false, "授权 state 无效或已过期，请重新点击「前往授权」。");
        }

        // state 一次性使用。
        row.OAuthState = null;
        row.OAuthStateExpiresAtUtc = null;

        var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "authorization_code",
            ["code"] = code.Trim(),
            ["client_id"] = row.ClientId,
            ["client_secret"] = row.ClientSecret,
            ["redirect_uri"] = row.RedirectUri,
        });
        var (success, payload, failure) = await PostFormAsync("/openapi/v2/token", form, cancellationToken);
        using var tokenDocument = payload;
        if (!success || payload is null)
        {
            await SaveCallbackFailureAsync(row, failure ?? "换取 access_token 失败。", now, cancellationToken);
            return (false, row.LastError!);
        }
        if (!TryApplyTokenPayload(row, payload, now, out var tokenError))
        {
            await SaveCallbackFailureAsync(row, tokenError!, now, cancellationToken);
            return (false, row.LastError!);
        }

        row.LastError = null;
        row.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);
        return (true, $"WorkBuddy 授权成功（open_id: {row.OpenId ?? "未知"}），现在可以向本机 WorkBuddy 下发任务指令了。");
    }

    public async Task<WorkBuddyStatusDto> GetStatusAsync(CancellationToken cancellationToken)
    {
        var row = await db.WorkBuddyIntegrations.AsNoTracking()
            .SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        if (row is null || !IsAuthorized(row))
        {
            if (row is not null && HasLocalConfig(row))
                return new WorkBuddyStatusDto(await ProbeLocalAsync(row, cancellationToken) == true, null);
            throw new DomainException("尚未完成 WorkBuddy 授权，请先保存应用凭据并点击「前往授权」。");
        }
        try
        {
            var online = await QueryOnlineAsync(row, cancellationToken);
            return new WorkBuddyStatusDto(online, null);
        }
        catch (DomainException exception)
        {
            await ClearErrorAsync(cancellationToken);
            throw new DomainException(exception.Message);
        }
    }

    public async Task<WorkBuddySendResultDto> SendMessageAsync(
        WorkBuddySendRequest request,
        int userId,
        string defaultRedirectUri,
        CancellationToken cancellationToken)
    {
        var content = (request.Content ?? string.Empty).Trim();
        if (content.Length == 0)
            throw new DomainException("请填写要发送给本机 WorkBuddy 的任务指令。");
        if (content.Length > MaxInstructionLength)
            throw new DomainException($"任务指令最多 {MaxInstructionLength} 个字符。");
        var agentName = string.IsNullOrWhiteSpace(request.AgentName) ? DefaultAgentName : request.AgentName.Trim();
        if (agentName.Length > 120) throw new DomainException("Agent 名称最多 120 个字符。");
        // 指令里提到工单（AP-279 / 工单链接）时自动附带工单上下文与操作接口说明，本机 CLI 无需登录网页即可开工。
        var prompt = await BuildDispatchPromptAsync(content, userId, defaultRedirectUri, cancellationToken);

        var row = await db.WorkBuddyIntegrations.SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        if (row is not null && HasLocalConfig(row))
            return await SendViaLocalBridgeAsync(row, agentName, content, prompt, userId, cancellationToken);
        if (row is null || string.IsNullOrWhiteSpace(row.ClientId) || string.IsNullOrWhiteSpace(row.ClientSecret))
            throw new DomainException("尚未配置 WorkBuddy 开放平台应用凭据，请先在「WorkBuddy 本机任务」填写 Client ID 与 Client Secret 并完成授权。");
        if (!IsAuthorized(row))
            throw new DomainException("尚未完成 WorkBuddy 授权，请先点击「前往授权」完成 OAuth 授权后再下发任务。");

        var now = DateTime.UtcNow;
        var accessToken = await EnsureAccessTokenAsync(row, now, cancellationToken);

        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, BaseUrl + "/openapi/v2/localassistant/message");
        httpRequest.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", accessToken);
        httpRequest.Headers.Accept.ParseAdd("application/json");
        httpRequest.Content = new StringContent(
            JsonSerializer.Serialize(new { content = prompt, msg_type = "text" }, JsonOptions),
            Encoding.UTF8,
            "application/json");

        var (status, body) = await SendAsync(httpRequest, cancellationToken);
        var (ok, messageId, requestId, errorMessage) = ParseMessageResponse(status, body);
        if (!ok && status == System.Net.HttpStatusCode.Unauthorized)
        {
            // access_token 被平台判定失效：清空并提示重新授权。
            row.AccessToken = null;
            row.TokenExpiresAtUtc = null;
            row.LastError = errorMessage ?? "WorkBuddy 授权已失效，请重新授权。";
            row.UpdatedAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(cancellationToken);
            await RecordCommandAsync(agentName, content, success: false, errorMessage!, requestId, userId, cancellationToken);
            throw new DomainException(row.LastError);
        }

        var command = await RecordCommandAsync(
            agentName,
            content,
            ok,
            ok ? $"WorkBuddy 本地助理已接收，message_id: {messageId ?? "未知"}（request_id: {requestId ?? "—"}）" : errorMessage,
            requestId,
            userId,
            cancellationToken);

        if (!ok)
        {
            row.LastError = Truncate(errorMessage, 1000);
            row.UpdatedAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(cancellationToken);
            throw new DomainException(errorMessage ?? "向本机 WorkBuddy 下发任务失败。");
        }

        if (!string.IsNullOrEmpty(row.LastError))
        {
            row.LastError = null;
            row.UpdatedAtUtc = DateTime.UtcNow;
            await db.SaveChangesAsync(cancellationToken);
        }
        return new WorkBuddySendResultDto(true, messageId, null, command.Id, requestId);
    }

    /// <summary>
    /// AP-280：把页面「发送指令」创建给 WorkBuddy Agent 的 instruction 指令转交本机 CLI 执行。
    /// 仅处理尚未领取、Agent 类型为 WorkBuddy 且已配置本机桥接的指令；否则保持待领取由 Agent 自行轮询。
    /// </summary>
    public async Task<bool> DispatchInstructionCommandAsync(long commandId, CancellationToken cancellationToken)
    {
        var command = await db.AgentCommands.SingleOrDefaultAsync(item => item.Id == commandId, cancellationToken);
        if (command is null
            || command.CommandType != AgentManagementService.CommandInstruction
            || command.Status != AgentManagementService.CommandPending)
            return false;

        var agent = await db.Agents.AsNoTracking()
            .SingleOrDefaultAsync(item => item.Name == command.AgentName, cancellationToken);
        if (agent is null || !string.Equals(agent.AgentType, "WorkBuddy", StringComparison.OrdinalIgnoreCase))
            return false;

        var row = await db.WorkBuddyIntegrations.SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        if (row is null || !HasLocalConfig(row))
            return false;

        var content = command.Message ?? string.Empty;
        command.Status = AgentManagementService.CommandDelivered;
        command.ConsumedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);

        var (ok, statusCode, body, failure) = await PostLocalTaskAsync(row, content, cancellationToken);
        var now = DateTime.UtcNow;
        if (ok)
        {
            var resultText = ParseLocalTaskResult(body) ?? "本机任务已执行完成。";
            command.Status = AgentManagementService.CommandDone;
            command.Result = Truncate($"frp 直连执行成功：{resultText}", 1000);
            command.CompletedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }

        if (statusCode is 401 or 403)
        {
            command.Status = AgentManagementService.CommandFailed;
            command.Result = $"本机任务 API 拒绝了令牌（HTTP {statusCode}），请检查「本机任务 API 令牌」配置。";
            command.CompletedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }

        if (statusCode != 0)
        {
            command.Status = AgentManagementService.CommandFailed;
            command.Result = Truncate(failure ?? $"本机任务 API 返回 HTTP {statusCode}。", 1000);
            command.CompletedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }

        if (failure == LocalTaskTimeoutFailure)
        {
            command.Status = AgentManagementService.CommandFailed;
            command.Result = Truncate($"本机任务执行超过 {LocalTaskTimeoutSeconds} 秒仍未返回（可能仍在后台运行），为避免重复执行未转入队列，请稍后在本机任务日志查看结果。", 1000);
            command.CompletedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }

        // statusCode == 0 且非超时：frp 不可达，回落数据库队列，由本机 worker 轮询领取并回写结果。
        command.Status = AgentManagementService.CommandPending;
        command.ConsumedAtUtc = null;
        command.Result = Truncate($"frp 通道不可用（{failure ?? "连接失败"}），已进入数据库队列，等待本机 worker 领取执行。", 1000);
        db.LocalTasks.Add(new LocalTask
        {
            Instruction = content,
            Status = LocalTask.StatusPending,
            CreatedByUserId = command.CreatedByUserId,
            AgentCommandId = command.Id,
            CreatedAtUtc = now,
        });
        await db.SaveChangesAsync(cancellationToken);
        return true;
    }

    /// <summary>
    /// 本机任务桥接：优先经 frp 直连本机任务 API（HTTP）执行并返回结果；
    /// 只有连不上/超时（frp 不通）才降级为写入 LocalTasks 队列，由本机 worker 轮询领取执行。
    /// </summary>
    private async Task<WorkBuddySendResultDto> SendViaLocalBridgeAsync(
        WorkBuddyIntegration row,
        string agentName,
        string content,
        string prompt,
        int userId,
        CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var (ok, statusCode, body, failure) = await PostLocalTaskAsync(row, prompt, cancellationToken);
        if (ok)
        {
            var resultText = ParseLocalTaskResult(body) ?? "本机任务已执行完成。";
            var command = await RecordCommandAsync(agentName, content, true, $"frp 直连执行成功：{resultText}", null, userId, cancellationToken);
            if (row.LastError is not null)
            {
                row.LastError = null;
                row.UpdatedAtUtc = now;
                await db.SaveChangesAsync(cancellationToken);
            }
            return new WorkBuddySendResultDto(true, null, null, command.Id, null, "frp", false, Truncate(resultText, 1000));
        }

        if (statusCode is 401 or 403)
        {
            var message = "本机任务 API 拒绝了令牌（HTTP " + statusCode + "），请检查「本机任务 API 令牌」配置。";
            await RecordCommandAsync(agentName, content, false, message, null, userId, cancellationToken);
            throw new DomainException(message);
        }

        if (statusCode != 0)
        {
            // 本机任务 API 已响应但执行失败（如 CLI 报错）：直接反馈失败原因，不再入队。
            var message = failure ?? $"本机任务 API 返回 HTTP {statusCode}。";
            await RecordCommandAsync(agentName, content, false, message, null, userId, cancellationToken);
            throw new DomainException(message);
        }

        if (failure == LocalTaskTimeoutFailure)
        {
            // 本机 CLI 可能仍在后台执行：此时再入队会让 worker 把同一任务重复跑一遍，直接报错不回退队列。
            var timeoutMessage = $"本机任务执行超过 {LocalTaskTimeoutSeconds} 秒仍未返回（可能仍在后台运行），为避免重复执行未转入队列，请稍后在本机任务日志查看结果。";
            await RecordCommandAsync(agentName, content, false, timeoutMessage, null, userId, cancellationToken);
            throw new DomainException(timeoutMessage);
        }

        // statusCode == 0：网络不可达/超时（frp 不通）→ 入队，等本机 worker 轮询领取。
        var note = $"frp 通道不可用（{failure ?? "连接失败"}），已进入数据库队列，等待本机 worker 领取执行。";
        var queueCommand = new AgentCommand
        {
            AgentName = agentName,
            CommandType = AgentManagementService.CommandInstruction,
            Message = content,
            Status = AgentManagementService.CommandPending,
            CreatedByUserId = userId,
            CreatedAtUtc = now,
            Result = Truncate(note, 1000),
        };
        db.AgentCommands.Add(queueCommand);
        await db.SaveChangesAsync(cancellationToken);
        db.LocalTasks.Add(new LocalTask
        {
            Instruction = prompt,
            Status = LocalTask.StatusPending,
            CreatedByUserId = userId,
            AgentCommandId = queueCommand.Id,
            CreatedAtUtc = now,
        });
        await db.SaveChangesAsync(cancellationToken);
        return new WorkBuddySendResultDto(true, null, null, queueCommand.Id, null, "queue", true, note);
    }

    private async Task<(bool Ok, int StatusCode, string Body, string? Failure)> PostLocalTaskAsync(
        WorkBuddyIntegration row,
        string content,
        CancellationToken cancellationToken)
    {
        var url = row.LocalApiBaseUrl!.TrimEnd('/') + "/api/tasks";
        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, url);
        httpRequest.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", row.LocalApiToken);
        httpRequest.Headers.Accept.ParseAdd("application/json");
        httpRequest.Content = new StringContent(
            JsonSerializer.Serialize(new { instruction = content }, JsonOptions),
            Encoding.UTF8,
            "application/json");
        var client = httpClientFactory.CreateClient("workbuddy");
        client.Timeout = TimeSpan.FromSeconds(LocalTaskTimeoutSeconds + 10);
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(LocalTaskTimeoutSeconds));
        try
        {
            using var response = await client.SendAsync(httpRequest, timeout.Token);
            var body = await response.Content.ReadAsStringAsync(timeout.Token);
            var status = (int)response.StatusCode;
            if (status is >= 200 and < 300)
            {
                var okFlag = TryReadLocalBool(body, "ok");
                if (okFlag is false)
                    return (false, status, body, ExtractLocalError(body) ?? "本机任务执行失败。");
                return (true, status, body, null);
            }
            return (false, status, body, ExtractLocalError(body));
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            return (false, 0, string.Empty, timeout.IsCancellationRequested ? LocalTaskTimeoutFailure : "调用本机任务 API 超时");
        }
        catch (HttpRequestException exception)
        {
            return (false, 0, string.Empty, exception.Message);
        }
    }

    private async Task<bool?> ProbeLocalAsync(WorkBuddyIntegration? row, CancellationToken cancellationToken)
    {
        if (row is null || string.IsNullOrWhiteSpace(row.LocalApiBaseUrl) || string.IsNullOrWhiteSpace(row.LocalApiToken))
            return null;
        try
        {
            var client = httpClientFactory.CreateClient("workbuddy");
            using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
            timeout.CancelAfter(TimeSpan.FromSeconds(4));
            using var response = await client.GetAsync(row.LocalApiBaseUrl.TrimEnd('/') + "/health", timeout.Token);
            return response.IsSuccessStatusCode;
        }
        catch (Exception) when (!cancellationToken.IsCancellationRequested)
        {
            return false;
        }
    }

    /// <summary>本机 worker 轮询领取一条待执行的队列任务；token 必须匹配 LocalApiToken。</summary>
    public async Task<LocalTaskDto?> ClaimLocalTaskAsync(string? token, CancellationToken cancellationToken)
    {
        await RequireWorkerTokenAsync(token, cancellationToken);
        await using var tx = await db.Database.BeginTransactionAsync(System.Data.IsolationLevel.Serializable, cancellationToken);
        var task = await db.LocalTasks
            .Where(item => item.Status == LocalTask.StatusPending)
            .OrderBy(item => item.Id)
            .FirstOrDefaultAsync(cancellationToken);
        if (task is null)
        {
            await tx.CommitAsync(cancellationToken);
            return null;
        }
        task.Status = LocalTask.StatusClaimed;
        task.ClaimedAtUtc = DateTime.UtcNow;
        task.Attempts += 1;
        await db.SaveChangesAsync(cancellationToken);
        await tx.CommitAsync(cancellationToken);
        return new LocalTaskDto(task.Id, task.Instruction, task.Attempts);
    }

    /// <summary>本机 worker 回写队列任务执行结果，并同步更新对应的 Agent 指令记录。</summary>
    public async Task CompleteLocalTaskAsync(long id, LocalTaskResultRequest request, string? token, CancellationToken cancellationToken)
    {
        await RequireWorkerTokenAsync(token, cancellationToken);
        var task = await db.LocalTasks.SingleOrDefaultAsync(item => item.Id == id, cancellationToken);
        if (task is null) throw new DomainException("队列任务不存在。");
        if (task.Status is LocalTask.StatusDone or LocalTask.StatusFailed) return;

        var now = DateTime.UtcNow;
        var success = request.Success;
        var resultText = (request.Result ?? string.Empty).Trim();
        var errorText = (request.Error ?? string.Empty).Trim();
        task.Status = success ? LocalTask.StatusDone : LocalTask.StatusFailed;
        task.Result = Truncate(resultText, 50000);
        task.Error = Truncate(errorText, 1000);
        task.FinishedAtUtc = now;
        if (task.AgentCommandId is long commandId)
        {
            var command = await db.AgentCommands.SingleOrDefaultAsync(item => item.Id == commandId, cancellationToken);
            if (command is not null)
            {
                command.Status = success ? AgentManagementService.CommandDone : AgentManagementService.CommandFailed;
                command.Result = Truncate(success ? $"本机 worker 执行成功：{resultText}" : $"本机 worker 执行失败：{errorText}", 1000);
                command.ConsumedAtUtc ??= task.ClaimedAtUtc ?? now;
                command.CompletedAtUtc = now;
            }
        }
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task RequireWorkerTokenAsync(string? token, CancellationToken cancellationToken)
    {
        var row = await db.WorkBuddyIntegrations.AsNoTracking()
            .SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        if (row is null || string.IsNullOrWhiteSpace(row.LocalApiToken) || string.IsNullOrWhiteSpace(token)
            || !TokenEquals(row.LocalApiToken, token))
            throw new DomainException("本机 worker 凭据无效。");
    }

    private static bool HasLocalConfig(WorkBuddyIntegration row)
        => !string.IsNullOrWhiteSpace(row.LocalApiBaseUrl) && !string.IsNullOrWhiteSpace(row.LocalApiToken);

    private static bool TokenEquals(string expected, string provided)
    {
        var a = Encoding.UTF8.GetBytes(expected);
        var b = Encoding.UTF8.GetBytes(provided);
        return a.Length == b.Length && CryptographicOperations.FixedTimeEquals(a, b);
    }

    private static bool? TryReadLocalBool(string body, string name)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            if (document.RootElement.TryGetProperty(name, out var value)
                && (value.ValueKind == JsonValueKind.True || value.ValueKind == JsonValueKind.False))
                return value.GetBoolean();
        }
        catch (JsonException)
        {
            // 非 JSON 响应忽略。
        }
        return null;
    }

    private static string? ParseLocalTaskResult(string body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            var result = ReadString(root, "result");
            if (!string.IsNullOrWhiteSpace(result)) return result;
            var error = ReadString(root, "error");
            if (!string.IsNullOrWhiteSpace(error)) return error;
        }
        catch (JsonException)
        {
            // 非 JSON 响应按原文返回。
        }
        return string.IsNullOrWhiteSpace(body) ? null : Truncate(body.Trim(), 1000);
    }

    private static string? ExtractLocalError(string body)
    {
        try
        {
            using var document = JsonDocument.Parse(body);
            var error = ReadString(document.RootElement, "error");
            if (!string.IsNullOrWhiteSpace(error)) return Truncate(error, 500);
        }
        catch (JsonException)
        {
            // 非 JSON 错误体按文本截断。
        }
        return string.IsNullOrWhiteSpace(body) ? null : Truncate(body.Trim(), 300);
    }

    /// <summary>提取指令里提到的工单编号（如 AP-279），保持出现顺序并去重。</summary>
    public static IReadOnlyList<string> ExtractIssueKeys(string? content)
    {
        if (string.IsNullOrWhiteSpace(content)) return [];
        var keys = new List<string>();
        foreach (Match match in IssueKeyPattern.Matches(content))
        {
            var key = match.Groups[1].Value;
            if (!keys.Contains(key, StringComparer.OrdinalIgnoreCase)) keys.Add(key);
            if (keys.Count >= MaxContextIssues) break;
        }
        return keys;
    }

    /// <summary>从回调地址推导服务对外根地址（scheme://host[:port]），用于拼本机动作接口。</summary>
    public static string ResolvePublicBaseUrl(string? defaultRedirectUri)
        => Uri.TryCreate(defaultRedirectUri, UriKind.Absolute, out var uri)
           && (uri.Scheme == Uri.UriSchemeHttp || uri.Scheme == Uri.UriSchemeHttps)
            ? uri.GetLeftPart(UriPartial.Authority)
            : string.Empty;

    /// <summary>
    /// 把用户指令扩成实际下发给本机 CLI 的提示词：指令里提到工单编号/工单链接时，
    /// 附带该工单的标题、状态、描述纯文本、最近评论、附件名，以及本机动作接口调用方式，
    /// 这样本机 CLI 不需要访问带登录态的网页链接。
    /// </summary>
    public async Task<string> BuildDispatchPromptAsync(
        string content,
        int userId,
        string defaultRedirectUri,
        CancellationToken cancellationToken)
    {
        var keys = ExtractIssueKeys(content);
        if (keys.Count == 0) return content;
        var baseUrl = ResolvePublicBaseUrl(defaultRedirectUri);
        var blocks = new List<string>();
        foreach (var key in keys)
        {
            var block = await DescribeIssueAsync(key, cancellationToken);
            if (block is not null) blocks.Add(block);
        }
        if (blocks.Count == 0) return content;

        var sample = keys[0].ToUpperInvariant();
        var footer = new StringBuilder();
        footer.AppendLine("【工单操作接口】需要查询工单、修改状态或追加评论时，直接用命令行调用下面的接口，不要访问网页链接：");
        footer.AppendLine(baseUrl.Length > 0
            ? $"- 地址：POST {baseUrl}{LocalActionsPath}（等价于 $AGENT_PILOT_BASE_URL{LocalActionsPath}）"
            : $"- 地址：POST $AGENT_PILOT_BASE_URL{LocalActionsPath}");
        footer.AppendLine("- 鉴权：请求头 X-Task-Token: $AGENT_PILOT_TASK_TOKEN（本机已注入这两个环境变量）");
        footer.AppendLine($$"""- 查询：{"action":"get_issue","issueKey":"{{sample}}","userId":{{userId}}}""");
        footer.AppendLine($$"""- 改状态：{"action":"move","issueKey":"{{sample}}","status":"进行中","userId":{{userId}}}（status 可填 草稿/待办/进行中/待发布/待验收/已关闭，或看板列名）""");
        footer.AppendLine($$"""- 加评论：{"action":"comment","issueKey":"{{sample}}","body":"评论内容","userId":{{userId}}}""");
        var footerText = footer.ToString();

        var builder = new StringBuilder(content);
        builder.AppendLine();
        builder.AppendLine();
        builder.AppendLine("===== 以下是 Agent Pilot 自动附加的工单上下文（无需打开浏览器链接或登录） =====");
        builder.AppendLine($"发起人（userId）：{userId}");
        foreach (var block in blocks)
        {
            if (builder.Length + block.Length + footerText.Length > MaxPromptChars) break;
            builder.AppendLine();
            builder.AppendLine(block);
        }
        builder.AppendLine();
        builder.Append(footerText);
        return builder.ToString();
    }

    private async Task<string?> DescribeIssueAsync(string issueKey, CancellationToken cancellationToken)
    {
        var (prefix, number) = ParseIssueKey(issueKey);
        if (prefix is null || number is null) return null;
        var issue = await db.Issues.AsNoTracking()
            .Include(item => item.Project)
            .Include(item => item.Column)
            .Include(item => item.Assignee)
            .FirstOrDefaultAsync(item => item.Project!.Key == prefix && item.Number == number.Value, cancellationToken);
        if (issue is null) return null;

        var builder = new StringBuilder();
        builder.AppendLine($"工单 {prefix}-{issue.Number}：{issue.Title}");
        builder.AppendLine($"- 当前状态：{issue.Column?.Name ?? "未知"}（类别 {issue.Column?.Category}，常用中文名：{StatusDisplayName(issue.Column?.Category)}）");
        builder.AppendLine($"- 项目：{issue.Project?.Name}（{issue.Project?.Key}）｜类型：{issue.Type}｜优先级：{issue.Priority}｜负责人：{issue.Assignee?.DisplayName ?? "未分配"}｜自动执行：{(issue.AutoExecute ? "是" : "否")}");
        var description = TruncateText(HtmlToPlainText(issue.Description), MaxDescriptionChars);
        builder.AppendLine("- 描述：" + (string.IsNullOrWhiteSpace(description) ? "（无描述）" : "\n" + description));
        var comments = await db.Comments.AsNoTracking()
            .Where(comment => comment.IssueId == issue.Id)
            .OrderByDescending(comment => comment.CreatedAtUtc).ThenByDescending(comment => comment.Id)
            .Take(MaxIssueComments)
            .Select(comment => new
            {
                comment.Body,
                comment.CreatedAtUtc,
                AuthorName = comment.Author != null ? comment.Author.DisplayName : "未知",
            })
            .ToListAsync(cancellationToken);
        if (comments.Count > 0)
        {
            builder.AppendLine($"- 最近 {comments.Count} 条评论（新→旧）：");
            foreach (var comment in comments)
                builder.AppendLine($"  · [{comment.CreatedAtUtc:yyyy-MM-dd HH:mm} UTC] {comment.AuthorName}：{TruncateText(HtmlToPlainText(comment.Body), MaxIssueCommentChars)}");
        }
        var attachments = await db.Attachments.AsNoTracking()
            .Where(item => item.IssueId == issue.Id)
            .OrderBy(item => item.Id)
            .Select(item => new { item.FileName, item.ContentType, item.SizeBytes })
            .ToListAsync(cancellationToken);
        if (attachments.Count > 0)
            builder.AppendLine("- 附件（网页查看需登录，仅列文件名）：" + string.Join("、", attachments.Select(item => $"{item.FileName}（{item.ContentType}, {item.SizeBytes} 字节）")));
        return builder.ToString().TrimEnd();
    }

    /// <summary>
    /// 本机任务动作：本机 CLI 凭 X-Task-Token 调用，支持 get_issue（读工单快照）/ move（按状态名或列 ID 移动）/ comment（追加评论）。
    /// 操作人以请求里的 userId 为准，缺省取最近一次本机任务的发起人。
    /// </summary>
    public async Task<LocalTaskActionResponseDto> ExecuteLocalTaskActionAsync(
        LocalTaskActionRequest request,
        string? token,
        CancellationToken cancellationToken)
    {
        await RequireWorkerTokenAsync(token, cancellationToken);
        var action = (request.Action ?? string.Empty).Trim().ToLowerInvariant();
        var issueKey = (request.IssueKey ?? string.Empty).Trim();
        if (issueKey.Length == 0) throw new DomainException("缺少 issueKey，例如 AP-279。");
        var (prefix, number) = ParseIssueKey(issueKey);
        var issue = prefix is null || number is null
            ? null
            : await db.Issues.AsNoTracking()
                .Include(item => item.Project)
                .FirstOrDefaultAsync(item => item.Project!.Key == prefix && item.Number == number.Value, cancellationToken);
        if (issue is null) throw new DomainException($"工单 {issueKey.ToUpperInvariant()} 不存在。", StatusCodes.Status404NotFound);
        var displayKey = $"{issue.Project!.Key}-{issue.Number}";

        if (action is "get_issue" or "get")
        {
            var snapshot = await BuildIssueSnapshotAsync(issue.Id, cancellationToken);
            return new LocalTaskActionResponseDto(true, $"已读取工单 {displayKey}（当前状态：{snapshot.Status}）。", snapshot);
        }

        var userId = request.UserId ?? await ResolveActionUserIdAsync(cancellationToken);
        if (action == "move")
            return await MoveByActionAsync(issue.Id, displayKey, userId, request, cancellationToken);
        if (action == "comment")
        {
            var body = (request.Body ?? string.Empty).Trim();
            if (body.Length == 0) throw new DomainException("comment 动作需要非空的 body。");
            if (body.Length > 4000) throw new DomainException("评论内容最多 4000 个字符。");
            var created = await commentService.AddAsync(issue.Id, userId, new AddCommentRequest(body), cancellationToken);
            var snapshot = await BuildIssueSnapshotAsync(issue.Id, cancellationToken);
            return new LocalTaskActionResponseDto(true, $"已为 {displayKey} 添加评论（评论 id {created.Id}）。", snapshot);
        }
        throw new DomainException("不支持的 action，可用：get_issue / move / comment。");
    }

    private async Task<LocalTaskActionResponseDto> MoveByActionAsync(
        int issueId,
        string displayKey,
        int userId,
        LocalTaskActionRequest request,
        CancellationToken cancellationToken)
    {
        var projectId = await db.Issues.AsNoTracking()
            .Where(item => item.Id == issueId)
            .Select(item => item.ProjectId)
            .SingleAsync(cancellationToken);
        var columns = await db.BoardColumns.AsNoTracking()
            .Where(item => item.ProjectId == projectId)
            .OrderBy(item => item.SortOrder)
            .ToListAsync(cancellationToken);
        var currentColumnId = await db.Issues.AsNoTracking()
            .Where(item => item.Id == issueId)
            .Select(item => item.ColumnId)
            .SingleAsync(cancellationToken);
        var column = ResolveActionColumn(columns, request);
        if (column.Id == currentColumnId)
        {
            var snapshot = await BuildIssueSnapshotAsync(issueId, cancellationToken);
            return new LocalTaskActionResponseDto(true, $"工单 {displayKey} 已处于「{column.Name}」，无需移动。", snapshot);
        }
        await issueService.MoveAsync(issueId, userId, new MoveIssueRequest(column.Id, null), cancellationToken);
        var moved = await BuildIssueSnapshotAsync(issueId, cancellationToken);
        return new LocalTaskActionResponseDto(true, $"工单 {displayKey} 已移动到「{column.Name}」。", moved);
    }

    private static BoardColumn ResolveActionColumn(IReadOnlyList<BoardColumn> columns, LocalTaskActionRequest request)
    {
        if (request.ColumnId is int columnId)
            return columns.FirstOrDefault(item => item.Id == columnId)
                ?? throw new DomainException($"目标列 {columnId} 不存在，可用列：{string.Join("、", columns.Select(item => $"{item.Name}({item.Id})"))}。");
        var status = (request.Status ?? string.Empty).Trim();
        if (status.Length == 0) throw new DomainException("move 动作需要 status（如 进行中）或 columnId。");
        var byName = columns.FirstOrDefault(item => string.Equals(item.Name, status, StringComparison.OrdinalIgnoreCase));
        if (byName is not null) return byName;
        if (StatusAliasToCategory(status) is ColumnCategory category)
            return columns.FirstOrDefault(item => item.Category == category)
                ?? throw new DomainException($"项目中没有类别为 {category} 的看板列，可用列：{string.Join("、", columns.Select(item => item.Name))}。");
        throw new DomainException($"未知状态「{status}」，可用列：{string.Join("、", columns.Select(item => item.Name))}（也可直接传 columnId）。");
    }

    private static ColumnCategory? StatusAliasToCategory(string status) => status.Trim().ToLowerInvariant() switch
    {
        "草稿" or "draft" => ColumnCategory.Draft,
        "待办" or "待处理" or "todo" or "to do" or "to-do" => ColumnCategory.Todo,
        "进行中" or "处理中" or "in progress" or "inprogress" or "doing" or "progress" => ColumnCategory.InProgress,
        "待回复" or "等待回复" or "等待答复" or "waiting reply" or "waitingreply" => ColumnCategory.WaitingReply,
        "待发布" or "pending release" or "pendingrelease" => ColumnCategory.PendingRelease,
        "待验收" or "待验证" or "验收中" or "pending verification" or "pending review" or "pendingreview" or "pendingverification" => ColumnCategory.PendingReview,
        "已关闭" or "已完成" or "关闭" or "closed" or "done" or "resolved" => ColumnCategory.Closed,
        _ => null,
    };

    private static string StatusDisplayName(ColumnCategory? category) => category switch
    {
        ColumnCategory.Draft => "草稿",
        ColumnCategory.Todo => "待办",
        ColumnCategory.InProgress => "进行中",
        ColumnCategory.WaitingReply => "待回复",
        ColumnCategory.PendingRelease => "待发布",
        ColumnCategory.PendingReview => "待验收",
        ColumnCategory.Closed => "已关闭",
        _ => "未知",
    };

    private async Task<int> ResolveActionUserIdAsync(CancellationToken cancellationToken)
    {
        var userId = await db.LocalTasks.AsNoTracking()
            .OrderByDescending(item => item.Id)
            .Select(item => item.CreatedByUserId)
            .FirstOrDefaultAsync(cancellationToken)
            ?? await db.AgentCommands.AsNoTracking()
                .Where(item => item.CreatedByUserId != null)
                .OrderByDescending(item => item.Id)
                .Select(item => item.CreatedByUserId)
                .FirstOrDefaultAsync(cancellationToken);
        return userId ?? throw new DomainException("缺少 userId，无法确定以哪个用户身份执行工单动作。");
    }

    private async Task<LocalTaskIssueSnapshotDto> BuildIssueSnapshotAsync(int issueId, CancellationToken cancellationToken)
    {
        var issue = await db.Issues.AsNoTracking()
            .Include(item => item.Project)
            .Include(item => item.Column)
            .Include(item => item.Assignee)
            .FirstAsync(item => item.Id == issueId, cancellationToken);
        var comments = await db.Comments.AsNoTracking()
            .Where(comment => comment.IssueId == issueId)
            .OrderBy(comment => comment.CreatedAtUtc).ThenBy(comment => comment.Id)
            .Take(20)
            .Select(comment => new LocalTaskIssueCommentDto(
                comment.Author != null ? comment.Author.DisplayName : "未知",
                comment.CreatedAtUtc,
                comment.Body))
            .ToListAsync(cancellationToken);
        var attachments = await db.Attachments.AsNoTracking()
            .Where(item => item.IssueId == issueId)
            .OrderBy(item => item.Id)
            .Select(item => item.FileName)
            .ToListAsync(cancellationToken);
        return new LocalTaskIssueSnapshotDto(
            $"{issue.Project!.Key}-{issue.Number}",
            issue.Title,
            issue.Column?.Name ?? "未知",
            (issue.Column?.Category ?? ColumnCategory.Draft).ToString(),
            issue.ColumnId,
            issue.Project.Key,
            issue.Project.Name,
            issue.Type.ToString(),
            issue.Priority.ToString(),
            issue.Assignee?.DisplayName,
            issue.AutoExecute,
            TruncateText(HtmlToPlainText(issue.Description), 4000),
            comments,
            attachments);
    }

    private static (string? Prefix, int? Number) ParseIssueKey(string? issueKey)
    {
        var key = (issueKey ?? string.Empty).Trim();
        var dash = key.LastIndexOf('-');
        if (dash <= 0 || dash == key.Length - 1) return (null, null);
        var prefix = key[..dash].ToUpperInvariant();
        return int.TryParse(key[(dash + 1)..], out var number) && number > 0 ? (prefix, number) : (null, null);
    }

    private static string HtmlToPlainText(string? html)
    {
        if (string.IsNullOrWhiteSpace(html)) return string.Empty;
        var text = Regex.Replace(html, @"<\s*(br|/p|/div|/li|/h[1-6]|/tr)\s*/?\s*>", "\n", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"<\s*li[^>]*>", "- ", RegexOptions.IgnoreCase);
        text = Regex.Replace(text, @"<\s*[^>]+>", string.Empty);
        text = WebUtility.HtmlDecode(text).Replace("\r\n", "\n").Replace('\r', '\n');
        text = Regex.Replace(text, @"[ \t]+\n", "\n");
        text = Regex.Replace(text, @"\n{3,}", "\n\n");
        return text.Trim();
    }

    private static string TruncateText(string? value, int maxLength)
    {
        if (string.IsNullOrEmpty(value) || value.Length <= maxLength) return value ?? string.Empty;
        return value[..maxLength] + "…";
    }

    private async Task<WorkBuddyIntegration> EnsureConfigAsync(string defaultRedirectUri, CancellationToken cancellationToken)
    {
        var row = await db.WorkBuddyIntegrations.SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        if (row is null || string.IsNullOrWhiteSpace(row.ClientId) || string.IsNullOrWhiteSpace(row.ClientSecret))
            throw new DomainException("请先填写并保存 WorkBuddy 开放平台的 Client ID 与 Client Secret（需先在 https://open.workbuddy.cn/ 注册应用并开通本地助理权限）。");
        if (string.IsNullOrWhiteSpace(row.RedirectUri))
            row.RedirectUri = defaultRedirectUri;
        return row;
    }

    private async Task<string> EnsureAccessTokenAsync(WorkBuddyIntegration row, DateTime now, CancellationToken cancellationToken)
    {
        if (!string.IsNullOrWhiteSpace(row.AccessToken)
            && (row.TokenExpiresAtUtc is null || row.TokenExpiresAtUtc > now.Add(TokenRefreshSkew)))
            return row.AccessToken;

        if (string.IsNullOrWhiteSpace(row.RefreshToken))
        {
            row.AccessToken = null;
            row.TokenExpiresAtUtc = null;
            row.LastError = "WorkBuddy 授权已过期，请重新点击「前往授权」。";
            row.UpdatedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            throw new DomainException(row.LastError);
        }

        var form = new FormUrlEncodedContent(new Dictionary<string, string>
        {
            ["grant_type"] = "refresh_token",
            ["refresh_token"] = row.RefreshToken,
            ["client_id"] = row.ClientId,
            ["client_secret"] = row.ClientSecret,
        });
        var (success, payload, failure) = await PostFormAsync("/openapi/v2/token", form, cancellationToken);
        using var tokenDocument = payload;
        if (!success || payload is null)
        {
            row.AccessToken = null;
            row.TokenExpiresAtUtc = null;
            row.LastError = Truncate(failure ?? "刷新 WorkBuddy access_token 失败，请重新授权。", 1000);
            row.UpdatedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            throw new DomainException(row.LastError ?? "刷新 WorkBuddy access_token 失败，请重新授权。");
        }
        if (!TryApplyTokenPayload(row, payload, now, out var tokenError))
        {
            row.AccessToken = null;
            row.TokenExpiresAtUtc = null;
            row.LastError = Truncate(tokenError ?? "刷新 WorkBuddy access_token 失败，请重新授权。", 1000);
            row.UpdatedAtUtc = now;
            await db.SaveChangesAsync(cancellationToken);
            throw new DomainException(row.LastError ?? "刷新 WorkBuddy access_token 失败，请重新授权。");
        }
        row.LastError = null;
        row.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);
        return row.AccessToken!;
    }

    private async Task<bool> QueryOnlineAsync(WorkBuddyIntegration row, CancellationToken cancellationToken)
    {
        using var httpRequest = new HttpRequestMessage(HttpMethod.Get, BaseUrl + "/openapi/v2/localassistant");
        httpRequest.Headers.Authorization = new System.Net.Http.Headers.AuthenticationHeaderValue("Bearer", row.AccessToken);
        httpRequest.Headers.Accept.ParseAdd("application/json");
        var (status, body) = await SendAsync(httpRequest, cancellationToken);
        if (status == System.Net.HttpStatusCode.Unauthorized)
            throw new DomainException("WorkBuddy 授权已失效，请重新点击「前往授权」。");
        var (ok, online, error) = ParseOnlineResponse(status, body);
        if (!ok) throw new DomainException(error ?? "查询本机 WorkBuddy 在线状态失败。");
        return online;
    }

    private async Task<(bool Success, JsonDocument? Payload, string? Failure)> PostFormAsync(
        string path,
        FormUrlEncodedContent form,
        CancellationToken cancellationToken)
    {
        using var httpRequest = new HttpRequestMessage(HttpMethod.Post, BaseUrl + path) { Content = form };
        httpRequest.Headers.Accept.ParseAdd("application/json");
        var (status, body) = await SendAsync(httpRequest, cancellationToken);
        if (!IsSuccess(status))
            return (false, null, ExtractError(body) ?? $"WorkBuddy 开放平台返回 HTTP {(int)status}。");
        try
        {
            var document = JsonDocument.Parse(body);
            return (true, document, null);
        }
        catch (JsonException)
        {
            return (false, null, "WorkBuddy 开放平台返回了无法解析的响应。");
        }
    }

    private async Task<(System.Net.HttpStatusCode Status, string Body)> SendAsync(
        HttpRequestMessage request,
        CancellationToken cancellationToken)
    {
        var client = httpClientFactory.CreateClient("workbuddy");
        using var timeout = CancellationTokenSource.CreateLinkedTokenSource(cancellationToken);
        timeout.CancelAfter(TimeSpan.FromSeconds(20));
        try
        {
            using var response = await client.SendAsync(request, timeout.Token);
            var body = await response.Content.ReadAsStringAsync(timeout.Token);
            return (response.StatusCode, body);
        }
        catch (OperationCanceledException) when (!cancellationToken.IsCancellationRequested)
        {
            throw new DomainException("调用 WorkBuddy 开放平台超时，请稍后重试。");
        }
        catch (HttpRequestException exception)
        {
            throw new DomainException($"调用 WorkBuddy 开放平台失败：{exception.Message}");
        }
    }

    private static bool TryApplyTokenPayload(WorkBuddyIntegration row, JsonDocument payload, DateTime now, out string? error)
    {
        error = null;
        var root = payload.RootElement;
        var accessToken = ReadString(root, "access_token");
        if (string.IsNullOrWhiteSpace(accessToken))
        {
            error = ExtractErrorElement(root) ?? "WorkBuddy 未返回 access_token。";
            return false;
        }
        var expiresIn = ReadInt(root, "expires_in");
        row.AccessToken = accessToken;
        var refreshToken = ReadString(root, "refresh_token");
        if (!string.IsNullOrWhiteSpace(refreshToken)) row.RefreshToken = refreshToken;
        row.TokenExpiresAtUtc = now.AddSeconds(expiresIn is > 0 ? expiresIn.Value : 3600);
        var openId = ReadString(root, "open_id");
        if (!string.IsNullOrWhiteSpace(openId)) row.OpenId = openId;
        return true;
    }

    private static (bool Ok, bool Online, string? Error) ParseOnlineResponse(System.Net.HttpStatusCode status, string body)
    {
        if (!IsSuccess(status)) return (false, false, ExtractError(body) ?? $"WorkBuddy 开放平台返回 HTTP {(int)status}。");
        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            var code = ReadInt(root, "code");
            if (code is not null and not 0)
                return (false, false, ExtractErrorElement(root) ?? $"WorkBuddy 返回业务错误 code={code}。");
            if (root.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object
                && data.TryGetProperty("online", out var online) && (online.ValueKind == JsonValueKind.True || online.ValueKind == JsonValueKind.False))
                return (true, online.GetBoolean(), null);
            return (false, false, "WorkBuddy 在线状态响应缺少 data.online。");
        }
        catch (JsonException)
        {
            return (false, false, "WorkBuddy 在线状态响应无法解析。");
        }
    }

    private static (bool Ok, string? MessageId, string? RequestId, string? Error) ParseMessageResponse(
        System.Net.HttpStatusCode status,
        string body)
    {
        string? requestId = null;
        try
        {
            using var document = JsonDocument.Parse(body);
            var root = document.RootElement;
            requestId = ReadString(root, "request_id");
            if (!IsSuccess(status))
                return (false, null, requestId, ExtractErrorElement(root) ?? ExtractError(body) ?? $"WorkBuddy 开放平台返回 HTTP {(int)status}。");
            var code = ReadInt(root, "code");
            if (code is not null and not 0)
                return (false, null, requestId, ExtractErrorElement(root) ?? $"WorkBuddy 返回业务错误 code={code}。");
            var messageId = root.TryGetProperty("data", out var data) && data.ValueKind == JsonValueKind.Object
                ? ReadString(data, "message_id")
                : null;
            return (true, messageId, requestId, null);
        }
        catch (JsonException)
        {
            return (false, null, requestId, !IsSuccess(status) ? $"WorkBuddy 开放平台返回 HTTP {(int)status}。" : "WorkBuddy 响应无法解析。");
        }
    }

    private async Task<AgentCommand> RecordCommandAsync(
        string agentName,
        string content,
        bool success,
        string? result,
        string? requestId,
        int userId,
        CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var command = new AgentCommand
        {
            AgentName = agentName,
            CommandType = AgentManagementService.CommandInstruction,
            Message = content,
            Status = success ? AgentManagementService.CommandDone : AgentManagementService.CommandFailed,
            CreatedByUserId = userId,
            CreatedAtUtc = now,
            ConsumedAtUtc = now,
            CompletedAtUtc = now,
            Result = Truncate(result, 1000),
        };
        db.AgentCommands.Add(command);
        await db.SaveChangesAsync(cancellationToken);
        return command;
    }

    private async Task SaveCallbackFailureAsync(
        WorkBuddyIntegration row,
        string message,
        DateTime now,
        CancellationToken cancellationToken)
    {
        row.LastError = Truncate(message, 1000);
        row.OAuthState = null;
        row.OAuthStateExpiresAtUtc = null;
        row.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);
    }

    private async Task ClearErrorAsync(CancellationToken cancellationToken)
    {
        var row = await db.WorkBuddyIntegrations.SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
        if (row is null || row.LastError is null) return;
        row.LastError = null;
        row.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
    }

    private WorkBuddyConfigDto ToConfigDto(
        WorkBuddyIntegration? row,
        string defaultRedirectUri,
        bool? online,
        string? lastError,
        bool? localOnline = null)
        => new(
            row?.ClientId ?? string.Empty,
            !string.IsNullOrWhiteSpace(row?.ClientSecret),
            string.IsNullOrWhiteSpace(row?.RedirectUri) ? defaultRedirectUri : row!.RedirectUri,
            row is not null && IsAuthorized(row),
            row?.OpenId,
            row?.TokenExpiresAtUtc,
            lastError,
            online,
            BaseUrl,
            RequiredScope,
            CallbackPath,
            row?.LocalApiBaseUrl ?? string.Empty,
            !string.IsNullOrWhiteSpace(row?.LocalApiToken),
            localOnline);

    private static bool IsAuthorized(WorkBuddyIntegration row)
        => !string.IsNullOrWhiteSpace(row.AccessToken)
           && (row.TokenExpiresAtUtc is null || row.TokenExpiresAtUtc > DateTime.UtcNow
               || !string.IsNullOrWhiteSpace(row.RefreshToken));

    private static bool IsSuccess(System.Net.HttpStatusCode status) => (int)status is >= 200 and < 300;

    private static string? ReadString(JsonElement element, string name)
        => element.TryGetProperty(name, out var value) && value.ValueKind == JsonValueKind.String ? value.GetString() : null;

    private static int? ReadInt(JsonElement element, string name)
    {
        if (!element.TryGetProperty(name, out var value)) return null;
        if (value.ValueKind == JsonValueKind.Number && value.TryGetInt32(out var number)) return number;
        return value.ValueKind == JsonValueKind.String && int.TryParse(value.GetString(), out var parsed) ? parsed : null;
    }

    private static string? ExtractErrorElement(JsonElement root)
    {
        foreach (var name in new[] { "error_description", "message", "msg", "error" })
        {
            var value = ReadString(root, name);
            if (!string.IsNullOrWhiteSpace(value)) return value;
        }
        return null;
    }

    private static string? ExtractError(string body)
    {
        if (string.IsNullOrWhiteSpace(body)) return null;
        try
        {
            using var document = JsonDocument.Parse(body);
            var message = ExtractErrorElement(document.RootElement);
            if (!string.IsNullOrWhiteSpace(message)) return Truncate(message, 500);
        }
        catch (JsonException)
        {
            // 非 JSON 错误体按文本截断返回。
        }
        return Truncate(body.Trim(), 200);
    }

    private static string? Truncate(string? value, int maxLength)
    {
        if (string.IsNullOrEmpty(value)) return value;
        return value.Length <= maxLength ? value : value[..maxLength];
    }
}
