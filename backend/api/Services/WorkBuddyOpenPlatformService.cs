using System.Security.Cryptography;
using System.Text;
using System.Text.Encodings.Web;
using System.Text.Json;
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
    IConfiguration configuration)
{
    public const int SingletonId = 1;
    public const string RequiredScope = "user.localassistant.invokable user.localassistant.readable";
    public const string DefaultAgentName = "Work Buddy";
    public const string DefaultBaseUrl = "https://www.workbuddy.cn";
    public const string CallbackPath = "/api/workbuddy/callback";
    private const int MaxInstructionLength = 1000;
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
        return ToConfigDto(row, defaultRedirectUri, online, lastError);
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
        if (clientId.Length == 0)
            throw new DomainException("请填写 WorkBuddy 开放平台的 Client ID。");
        if (clientSecret.Length == 0 && string.IsNullOrWhiteSpace(row.ClientSecret))
            throw new DomainException("请填写 WorkBuddy 开放平台的 Client Secret。");

        var redirectUri = (request.RedirectUri ?? string.Empty).Trim();
        if (redirectUri.Length == 0) redirectUri = defaultRedirectUri;
        if (redirectUri.Length > 500) throw new DomainException("回调地址最多 500 个字符。");
        if (!Uri.TryCreate(redirectUri, UriKind.Absolute, out var parsed)
            || (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps))
            throw new DomainException("回调地址必须是 http/https 开头的完整 URL，例如 https://agentpilot.ink/api/workbuddy/callback。");

        var credentialsChanged = !string.Equals(row.ClientId, clientId, StringComparison.Ordinal)
            || (clientSecret.Length > 0 && !string.Equals(row.ClientSecret, clientSecret, StringComparison.Ordinal));

        row.ClientId = clientId;
        if (clientSecret.Length > 0) row.ClientSecret = clientSecret;
        row.RedirectUri = redirectUri;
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
        return ToConfigDto(row, defaultRedirectUri, online: null, lastError: null);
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
            throw new DomainException("尚未完成 WorkBuddy 授权，请先保存应用凭据并点击「前往授权」。");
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

        var row = await db.WorkBuddyIntegrations.SingleOrDefaultAsync(item => item.Id == SingletonId, cancellationToken);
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
            JsonSerializer.Serialize(new { content, msg_type = "text" }, JsonOptions),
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
        string? lastError)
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
            CallbackPath);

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
