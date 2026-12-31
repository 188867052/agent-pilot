using System.Text.Encodings.Web;
using System.Text.Json;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-253：界面展示配置持久化。原来是浏览器 localStorage 的全局配置（状态显示名与启用开关、导航显隐）
/// 改为站点级共享（ScopeKey='global'），个人配置（全局列表列配置、列表筛选偏好）按登录用户各存一份
/// （ScopeKey='user:{userId}'）。前端 localStorage 仅保留首屏缓存，登录后从本接口覆盖。
/// </summary>
public sealed class UiSettingsService(AppDbContext db)
{
    public const int MaxKeyLength = 64;
    public const int MaxValueLength = 64 * 1024;

    public const string StatusConfigKey = "status-config";
    public const string NavVisibilityKey = "nav-visibility";
    public const string BoardColumnsKey = "board-columns";
    /// <summary>AP-363：看板状态栏每页显示的状态数量（全局共享，默认 5）。</summary>
    public const string BoardColumnPaginationKey = "board-column-pagination";
    public const string TableColumnsKey = "table-columns";
    public const string ListFiltersKey = "list-filters";
    /// <summary>AP-354：设置页（SQL 性能统计 / Agent 状态 / 系统告警）的分页设置（每页条数），按登录用户各存一份。</summary>
    public const string SettingsPaginationKey = "settings-pagination";
    /// <summary>AP-364：Agent 项目角色字典（全局共享，Agent 状态页「项目角色」配置入口读写；值为 JSON 字符串数组，如 ["开发 Agent","测试 Agent"]）。</summary>
    public const string AgentRolesKey = "agent-roles";

    private const string GlobalScope = "global";

    /// <summary>站点级共享配置：所有用户读写同一份。</summary>
    private static readonly HashSet<string> GlobalKeys = new(StringComparer.Ordinal)
    {
        StatusConfigKey,
        NavVisibilityKey,
        BoardColumnsKey,
        BoardColumnPaginationKey,
        AgentRolesKey,
    };

    /// <summary>个人配置：按登录用户隔离。</summary>
    private static readonly HashSet<string> UserKeys = new(StringComparer.Ordinal)
    {
        TableColumnsKey,
        ListFiltersKey,
        SettingsPaginationKey,
    };

    private static string UserScope(int userId) => "user:" + userId.ToString(System.Globalization.CultureInfo.InvariantCulture);

    /// <summary>
    /// AP-364：校验并规范化 agent-roles 配置值：必须是项目角色白名单（<see cref="Models.AgentProjectRoles.All"/>）内的非空字符串数组，
    /// 去重并保持输入顺序；非法值抛出 <see cref="DomainException"/> 拒绝。返回规范 JSON 文本。
    /// </summary>
    private static string NormalizeAgentRolesJson(string raw)
    {
        List<string>? roles;
        try
        {
            roles = JsonSerializer.Deserialize<List<string>>(raw);
        }
        catch (JsonException)
        {
            throw new DomainException("Agent 项目角色配置必须是字符串数组（JSON），如 [\"开发 Agent\",\"测试 Agent\"]。");
        }
        if (roles is null || roles.Count == 0)
            throw new DomainException("Agent 项目角色配置至少保留一个角色。");
        var normalized = new List<string>();
        foreach (var role in roles)
        {
            if (string.IsNullOrWhiteSpace(role)) continue;
            var trimmed = role.Trim();
            if (!Models.AgentProjectRoles.All.Contains(trimmed, StringComparer.Ordinal))
                throw new DomainException($"Agent 项目角色无效：{trimmed}。可选值：{string.Join(" / ", Models.AgentProjectRoles.All)}。");
            if (!normalized.Contains(trimmed, StringComparer.Ordinal)) normalized.Add(trimmed);
        }
        if (normalized.Count == 0)
            throw new DomainException("Agent 项目角色配置至少保留一个角色。");
        // 角色名为中文：不转义为 \uXXXX，便于接口返回与直接回显。
        return JsonSerializer.Serialize(normalized, new JsonSerializerOptions { Encoder = JavaScriptEncoder.UnsafeRelaxedJsonEscaping });
    }

    /// <summary>返回 null 表示不支持的配置项；否则返回 "global" 或 "user"。</summary>
    public static string? ResolveScope(string? key)
    {
        if (string.IsNullOrEmpty(key)) return null;
        if (GlobalKeys.Contains(key)) return GlobalScope;
        if (UserKeys.Contains(key)) return "user";
        return null;
    }

    /// <summary>读取当前用户可见的全部配置：全局配置 + 该用户的个人配置。</summary>
    public async Task<Dictionary<string, string>> GetAllAsync(int userId, CancellationToken cancellationToken = default)
    {
        var userScope = UserScope(userId);
        var rows = await db.UiSettings.AsNoTracking()
            .Where(row => row.ScopeKey == GlobalScope || row.ScopeKey == userScope)
            .ToListAsync(cancellationToken);

        var result = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (var row in rows)
        {
            if (GlobalKeys.Contains(row.Key))
            {
                if (row.ScopeKey == GlobalScope) result[row.Key] = row.Value;
            }
            else if (UserKeys.Contains(row.Key) && row.ScopeKey == userScope)
            {
                result[row.Key] = row.Value;
            }
        }
        return result;
    }

    public async Task<UiSettingDto> SetAsync(
        string key,
        string? value,
        int userId,
        string? updatedBy,
        CancellationToken cancellationToken = default)
    {
        var normalizedKey = (key ?? string.Empty).Trim().ToLowerInvariant();
        var scope = ResolveScope(normalizedKey)
            ?? throw new DomainException($"不支持的界面配置项：{normalizedKey}。");
        if (normalizedKey.Length > MaxKeyLength)
            throw new DomainException($"配置项标识过长（最多 {MaxKeyLength} 个字符）。");

        var normalizedValue = value ?? string.Empty;
        if (normalizedValue.Length == 0)
            throw new DomainException("配置值不能为空。");
        if (normalizedValue.Length > MaxValueLength)
            throw new DomainException($"配置值过长（最多 {MaxValueLength} 个字符）。");
        try
        {
            using var _ = JsonDocument.Parse(normalizedValue);
        }
        catch (JsonException)
        {
            throw new DomainException("配置值必须是合法的 JSON 文本。");
        }

        if (normalizedKey == AgentRolesKey) normalizedValue = NormalizeAgentRolesJson(normalizedValue);

        var scopeKey = scope == GlobalScope ? GlobalScope : UserScope(userId);
        var now = DateTime.UtcNow;
        var row = await db.UiSettings.FirstOrDefaultAsync(
            item => item.ScopeKey == scopeKey && item.Key == normalizedKey,
            cancellationToken);
        if (row is null)
        {
            db.UiSettings.Add(new Models.UiSetting
            {
                ScopeKey = scopeKey,
                Key = normalizedKey,
                Value = normalizedValue,
                UpdatedAtUtc = now,
                UpdatedBy = updatedBy,
            });
        }
        else
        {
            row.Value = normalizedValue;
            row.UpdatedAtUtc = now;
            row.UpdatedBy = updatedBy;
        }
        await db.SaveChangesAsync(cancellationToken);
        return new UiSettingDto(normalizedKey, normalizedValue);
    }
}
