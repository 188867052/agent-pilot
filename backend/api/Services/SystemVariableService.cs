using System.Text.RegularExpressions;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using Microsoft.EntityFrameworkCore;
using SharedKit.Configuration;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-176 / AP-251：通用「系统变量表」读写。存储与脱敏/默认值等通用逻辑统一走公共组件库
/// <see cref="SharedKit.Configuration.SystemVariableService"/>（通过 <see cref="ISystemVariableStore"/> 适配本项目的
/// SystemVariables 单表 key/value 行）；本类只保留本项目的变量命名规则（小写点分标识、64 字符内）与对外 DTO。
/// </summary>
public sealed partial class SystemVariableService
{
    public const int MaxKeyLength = 64;
    public const int MaxValueLength = 500;

    /// <summary>状态统计自动刷新间隔（秒），AP-132 的配置迁到系统变量表。</summary>
    public const string StatsRefreshSecondsKey = "stats.refreshSeconds";

    /// <summary>最近访问最多显示条数，AP-160 的配置迁到系统变量表。</summary>
    public const string RecentMaxItemsKey = "recent.maxItems";

    private readonly SharedKit.Configuration.SystemVariableService _shared;

    public SystemVariableService(AppDbContext db)
    {
        _shared = new SharedKit.Configuration.SystemVariableService(new SystemVariableStore(db));
    }

    [GeneratedRegex("^[a-z][a-zA-Z0-9]*(\\.[a-z][a-zA-Z0-9]*)*$")]
    private static partial Regex KeyPattern();

    public async Task<IReadOnlyList<SystemVariableDto>> GetAllAsync(CancellationToken cancellationToken = default)
    {
        var views = await _shared.ListAsync(cancellationToken);
        return views.Select(row => new SystemVariableDto(row.Name, row.Value ?? string.Empty, row.UpdatedAtUtc)).ToList();
    }

    public async Task<SystemVariableDto> SetAsync(string key, string value, CancellationToken cancellationToken = default)
    {
        var normalizedKey = (key ?? string.Empty).Trim();
        if (normalizedKey.Length == 0 || normalizedKey.Length > MaxKeyLength || !KeyPattern().IsMatch(normalizedKey))
            throw new DomainException($"变量名不合法：{normalizedKey}（需为小写字母开头的点分标识，如 stats.refreshSeconds）。");
        var normalizedValue = value ?? string.Empty;
        if (normalizedValue.Length > MaxValueLength)
            throw new DomainException($"变量值过长（最多 {MaxValueLength} 个字符）。");

        var saved = await _shared.UpsertAsync(normalizedKey, normalizedValue, cancellationToken: cancellationToken);
        return new SystemVariableDto(saved.Name, saved.Value ?? string.Empty, saved.UpdatedAtUtc);
    }

    /// <summary>把本项目的 SystemVariables 单表适配成共享组件的存储抽象。</summary>
    private sealed class SystemVariableStore(AppDbContext db) : ISystemVariableStore
    {
        public async Task<IReadOnlyList<SystemVariableEntry>> ListAsync(CancellationToken cancellationToken = default)
        {
            var rows = await db.SystemVariables.AsNoTracking()
                .OrderBy(row => row.Key)
                .ToListAsync(cancellationToken);
            return rows.Select(row => new SystemVariableEntry(row.Key, row.Value, UpdatedAtUtc: row.UpdatedAtUtc)).ToList();
        }

        public async Task UpsertAsync(SystemVariableEntry entry, CancellationToken cancellationToken = default)
        {
            var row = await db.SystemVariables.FirstOrDefaultAsync(item => item.Key == entry.Name, cancellationToken);
            var now = entry.UpdatedAtUtc == default ? DateTime.UtcNow : entry.UpdatedAtUtc;
            if (row is null)
            {
                db.SystemVariables.Add(new Models.SystemVariable { Key = entry.Name, Value = entry.Value, UpdatedAtUtc = now });
            }
            else
            {
                row.Value = entry.Value;
                row.UpdatedAtUtc = now;
            }
            await db.SaveChangesAsync(cancellationToken);
        }

        public async Task<bool> DeleteAsync(string name, CancellationToken cancellationToken = default)
        {
            var row = await db.SystemVariables.FirstOrDefaultAsync(item => item.Key == name, cancellationToken);
            if (row is null) return false;
            db.SystemVariables.Remove(row);
            await db.SaveChangesAsync(cancellationToken);
            return true;
        }
    }
}
