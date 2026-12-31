using AgentPilot.Api.Infrastructure;

namespace AgentPilot.Api.Models;

/// <summary>
/// AP-364：Agent 的「项目角色」白名单（架构评审 Agent / Release Agent / 开发 Agent / 测试 Agent）。
/// Agent 状态页原「类型」（WorkBuddy / General / AI / AI Agent，属运行端概念）收敛为项目职责角色；
/// 运行端信息如确需保留由客户端自行登记，不再作为 agentType 取值。MCP schema 的 enum 与本白名单保持一致。
/// </summary>
public static class AgentProjectRoles
{
    /// <summary>架构评审 Agent：架构评审定时任务 / 评审类 Agent。</summary>
    public const string ArchitectureReview = "架构评审 Agent";

    /// <summary>Release Agent：发布 / 部署相关 Agent。</summary>
    public const string Release = "Release Agent";

    /// <summary>开发 Agent：处理工单 / 写代码的 Agent（WorkBuddy-1252 等）。</summary>
    public const string Development = "开发 Agent";

    /// <summary>测试 Agent：验证 / 回归类 Agent。</summary>
    public const string Testing = "测试 Agent";

    /// <summary>未能判定职责时的兜底角色（注册 / 心跳未传 agentType 时使用）。</summary>
    public const string Default = Development;

    /// <summary>全部可用项目角色（顺序即展示顺序）。</summary>
    public static readonly string[] All = [ArchitectureReview, Release, Development, Testing];

    /// <summary>旧「类型 / 运行端」取值到项目角色的归一映射（存量迁移与运行时兜底归一）。</summary>
    public static readonly IReadOnlyDictionary<string, string> LegacyAliases = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase)
    {
        ["WorkBuddy"] = Development,
        ["Work Buddy"] = Development,
        ["General"] = Development,
        ["AI"] = Development,
        ["AI Agent"] = Development,
        ["千问Go"] = Development,
        ["Cloud"] = Development,
        ["开发"] = Development,
        ["Development"] = Development,
        ["架构评审"] = ArchitectureReview,
        ["架构评审 Agent"] = ArchitectureReview,
        ["ArchitectureReview"] = ArchitectureReview,
        ["Release"] = Release,
        ["ReleaseAgent"] = Release,
        ["Release Agent"] = Release,
        ["测试"] = Testing,
        ["测试 Agent"] = Testing,
        ["Testing"] = Testing
    };

    /// <summary>
    /// AP-364：把 agentType 归一为项目角色。
    /// - 已是白名单角色（忽略大小写 / 首尾空白）→ 返回白名单中的规范写法；
    /// - 旧类型 / 别名（WorkBuddy / General / AI / 千问Go / Cloud / ReleaseAgent 等）→ 映射到对应项目角色；
    /// - 其余非法值 → 抛出 <see cref="Infrastructure.DomainException"/> 拒绝。
    /// </summary>
    public static string Normalize(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return Default;
        var trimmed = value.Trim();
        if (trimmed.Length > 40)
            throw new DomainException("Agent 项目角色最长 40 个字符。");
        foreach (var role in All)
        {
            if (string.Equals(role, trimmed, StringComparison.OrdinalIgnoreCase)) return role;
        }
        if (LegacyAliases.TryGetValue(trimmed, out var mapped)) return mapped;
        throw new DomainException(
            $"Agent 项目角色无效：{trimmed}。可选值：{string.Join(" / ", All)}。");
    }

    /// <summary>判断是否为合法项目角色（白名单或其别名），不抛异常。</summary>
    public static bool IsValid(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return true;
        var trimmed = value.Trim();
        return All.Any(role => string.Equals(role, trimmed, StringComparison.OrdinalIgnoreCase))
            || LegacyAliases.ContainsKey(trimmed);
    }

    /// <summary>尝试归一为白名单角色；非法值返回 null。</summary>
    public static string? TryNormalize(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var trimmed = value.Trim();
        foreach (var role in All)
        {
            if (string.Equals(role, trimmed, StringComparison.OrdinalIgnoreCase)) return role;
        }
        return LegacyAliases.TryGetValue(trimmed, out var mapped) ? mapped : null;
    }
}
