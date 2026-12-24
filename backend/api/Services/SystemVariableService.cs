using System.Text.RegularExpressions;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-176：通用「系统变量表」读写。所有全局系统变量（如状态统计刷新间隔、最近访问条数）统一存到
/// SystemVariables 单表的 key/value 行里，不再为每个变量单独建表；前端各页面统一通过本服务读取。
/// </summary>
public sealed partial class SystemVariableService(AppDbContext db)
{
    public const int MaxKeyLength = 64;
    public const int MaxValueLength = 500;

    /// <summary>状态统计自动刷新间隔（秒），AP-132 的配置迁到系统变量表。</summary>
    public const string StatsRefreshSecondsKey = "stats.refreshSeconds";

    /// <summary>最近访问最多显示条数，AP-160 的配置迁到系统变量表。</summary>
    public const string RecentMaxItemsKey = "recent.maxItems";

    [GeneratedRegex("^[a-z][a-zA-Z0-9]*(\\.[a-z][a-zA-Z0-9]*)*$")]
    private static partial Regex KeyPattern();

    public async Task<IReadOnlyList<SystemVariableDto>> GetAllAsync(CancellationToken cancellationToken = default)
    {
        var rows = await db.SystemVariables.AsNoTracking()
            .OrderBy(row => row.Key)
            .ToListAsync(cancellationToken);
        return rows.Select(row => new SystemVariableDto(row.Key, row.Value, row.UpdatedAtUtc)).ToList();
    }

    public async Task<SystemVariableDto> SetAsync(string key, string value, CancellationToken cancellationToken = default)
    {
        var normalizedKey = (key ?? string.Empty).Trim();
        if (normalizedKey.Length == 0 || normalizedKey.Length > MaxKeyLength || !KeyPattern().IsMatch(normalizedKey))
            throw new DomainException($"变量名不合法：{normalizedKey}（需为小写字母开头的点分标识，如 stats.refreshSeconds）。");
        var normalizedValue = value ?? string.Empty;
        if (normalizedValue.Length > MaxValueLength)
            throw new DomainException($"变量值过长（最多 {MaxValueLength} 个字符）。");

        var row = await db.SystemVariables.FirstOrDefaultAsync(item => item.Key == normalizedKey, cancellationToken);
        var now = DateTime.UtcNow;
        if (row is null)
        {
            row = new SystemVariable { Key = normalizedKey, Value = normalizedValue, UpdatedAtUtc = now };
            db.SystemVariables.Add(row);
        }
        else
        {
            row.Value = normalizedValue;
            row.UpdatedAtUtc = now;
        }
        await db.SaveChangesAsync(cancellationToken);
        return new SystemVariableDto(row.Key, row.Value, row.UpdatedAtUtc);
    }
}
