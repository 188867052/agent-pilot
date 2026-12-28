using System.Text.RegularExpressions;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-164：服务管理里唯一的定时任务——超过设定小时数没有更新、且状态为 In Progress 的 issue
/// 自动刷回 To Do。自动调度（后台每分钟检查一次，启用时执行）与手动触发共用同一套逻辑；
/// 不需要任何启动参数，阈值小时数与启用开关持久化在数据库，可在页面随时修改。
/// </summary>
public sealed class StaleIssueAutomationService(AppDbContext db, ILogger<StaleIssueAutomationService>? logger = null)
{
    public const string TaskKey = "stale-issue-revert";
    public const int DefaultThresholdHours = 3;
    public const int MinThresholdHours = 1;
    public const int MaxThresholdHours = 720;
    /// <summary>WS-30：自动保留的日志上限提高到 500 条，页面支持分页浏览与手动清理。</summary>
    public const int MaxLogEntries = 500;
    public const int DefaultLogPageSize = 20;
    public const int MaxLogPageSize = 100;
    private const string AgentEmail = "agent@sso.com";
    private static readonly SemaphoreSlim RunLock = new(1, 1);

    /// <summary>AP-204：默认英文状态名在面向用户的文案里统一显示为中文，自定义列名保持原样。</summary>
    private static readonly Dictionary<string, string> StatusDisplayName = new(StringComparer.OrdinalIgnoreCase)
    {
        ["Draft"] = "草稿",
        ["Todo"] = "待办",
        ["To Do"] = "待办",
        ["In Progress"] = "进行中",
        ["Pending Release"] = "待发布",
        ["Pending Verification"] = "待验收",
        ["Pending Review"] = "待验收",
        ["Done"] = "待验收",
        ["Closed"] = "已关闭"
    };

    private static string StatusName(string? columnName)
    {
        var name = (columnName ?? string.Empty).Trim();
        return StatusDisplayName.TryGetValue(name, out var label) ? label : name;
    }

    /// <summary>AP-204：改动前落库的旧英文日志文案在读取展示时统一中文化（不改数据库原文）。</summary>
    private static string LocalizeLegacyMessage(string? message)
    {
        if (string.IsNullOrEmpty(message)) return string.Empty;
        var result = Regex.Replace(message!, @"\bIn Progress\b", "进行中");
        result = Regex.Replace(result, @"\bTo Do\b", "待办");
        result = Regex.Replace(result, @"\bissues\b", "工单");
        result = Regex.Replace(result, @"\bissue\b", "工单");
        return result;
    }

    public async Task<AutomationTaskStateDto> GetStateAsync(CancellationToken cancellationToken = default)
    {
        var setting = await LoadSettingAsync(cancellationToken);
        var now = DateTime.UtcNow;
        var hours = Math.Clamp(setting.StaleIssueThresholdHours, MinThresholdHours, MaxThresholdHours);
        var staleCount = await CountStaleIssuesAsync(hours, now, cancellationToken);
        var logRows = await db.AutomationRunLogs.AsNoTracking()
            .Where(log => log.TaskKey == TaskKey)
            .OrderByDescending(log => log.RanAtUtc)
            .ThenByDescending(log => log.Id)
            .Take(MaxLogEntries)
            .ToListAsync(cancellationToken);
        var logs = logRows
            .Select(log => new AutomationRunLogDto(log.Id, log.Trigger, log.RanAtUtc, log.AffectedCount, LocalizeLegacyMessage(log.Message)))
            .ToList();
        var latest = logs.FirstOrDefault();
        return new AutomationTaskStateDto(
            setting.StaleIssueEnabled,
            hours,
            staleCount,
            latest?.RanAtUtc,
            latest?.AffectedCount,
            logs);
    }

    /// <summary>WS-30：按时间倒序分页查询运行日志（page 从 1 开始，pageSize 限制在 1~100）。</summary>
    public async Task<AutomationRunLogPageDto> GetLogsAsync(int page, int pageSize, CancellationToken cancellationToken = default)
    {
        // AP-277：分页归一化走公共 Paging（未传页大小时取默认 20 条）。
        var (currentPage, size) = Paging.NormalizeOrDefault(page, pageSize, DefaultLogPageSize, MaxLogPageSize);
        var query = db.AutomationRunLogs.AsNoTracking().Where(log => log.TaskKey == TaskKey);
        var total = await query.CountAsync(cancellationToken);
        var rows = await query
            .OrderByDescending(log => log.RanAtUtc)
            .ThenByDescending(log => log.Id)
            .Skip(Paging.Skip(currentPage, size))
            .Take(size)
            .ToListAsync(cancellationToken);
        var items = rows
            .Select(log => new AutomationRunLogDto(log.Id, log.Trigger, log.RanAtUtc, log.AffectedCount, LocalizeLegacyMessage(log.Message)))
            .ToList();
        return new AutomationRunLogPageDto(items, total, currentPage, size);
    }

    /// <summary>WS-30：清空该定时任务的全部运行日志。</summary>
    public async Task<AutomationLogCleanupResultDto> ClearLogsAsync(CancellationToken cancellationToken = default)
    {
        await RunLock.WaitAsync(cancellationToken);
        try
        {
            var deleted = await db.AutomationRunLogs
                .Where(log => log.TaskKey == TaskKey)
                .ExecuteDeleteAsync(cancellationToken);
            return new AutomationLogCleanupResultDto(deleted, deleted == 0 ? "没有可清理的运行日志" : $"已清理 {deleted} 条运行日志");
        }
        finally
        {
            RunLock.Release();
        }
    }

    public async Task<AutomationTaskStateDto> UpdateSettingsAsync(
        bool enabled, int thresholdHours, CancellationToken cancellationToken = default)
    {
        if (thresholdHours < MinThresholdHours || thresholdHours > MaxThresholdHours)
            throw new DomainException($"超时小时数需在 {MinThresholdHours} ~ {MaxThresholdHours} 之间。");

        var setting = await LoadSettingAsync(cancellationToken);
        setting.StaleIssueEnabled = enabled;
        setting.StaleIssueThresholdHours = thresholdHours;
        setting.UpdatedAtUtc = DateTime.UtcNow;
        await db.SaveChangesAsync(cancellationToken);
        return await GetStateAsync(cancellationToken);
    }

    /// <summary>执行一次扫描：把超时未更新的 In Progress issue 刷回同项目的 To Do 列并记录日志/评论/变更历史。</summary>
    public async Task<AutomationRunResultDto> RunAsync(string trigger, CancellationToken cancellationToken = default)
    {
        var normalizedTrigger = string.Equals(trigger, "auto", StringComparison.OrdinalIgnoreCase) ? "auto" : "manual";
        await RunLock.WaitAsync(cancellationToken);
        try
        {
            var setting = await LoadSettingAsync(cancellationToken);
            if (normalizedTrigger == "auto" && !setting.StaleIssueEnabled)
            {
                return new AutomationRunResultDto(false, 0, "定时任务未启用，已跳过自动执行", [],
                    await GetStateAsync(cancellationToken));
            }

            var now = DateTime.UtcNow;
            var hours = Math.Clamp(setting.StaleIssueThresholdHours, MinThresholdHours, MaxThresholdHours);
            var cutoff = now.AddHours(-hours);
            var staleIssues = await db.Issues
                .Include(issue => issue.Column)
                .Where(issue => issue.Column!.Category == ColumnCategory.InProgress && issue.UpdatedAtUtc < cutoff)
                .OrderBy(issue => issue.UpdatedAtUtc)
                .ThenBy(issue => issue.Id)
                .ToListAsync(cancellationToken);

            var affectedKeys = new List<string>();
            if (staleIssues.Count > 0)
            {
                var projectIds = staleIssues.Select(issue => issue.ProjectId).Distinct().ToList();
                var projectKeys = await db.Projects.AsNoTracking()
                    .Where(project => projectIds.Contains(project.Id))
                    .ToDictionaryAsync(project => project.Id, project => project.Key, cancellationToken);
                var todoColumns = await db.BoardColumns.AsNoTracking()
                    .Where(column => projectIds.Contains(column.ProjectId) && column.Category == ColumnCategory.Todo)
                    .OrderBy(column => column.SortOrder)
                    .ThenBy(column => column.Id)
                    .ToListAsync(cancellationToken);
                var actor = await db.Users.AsNoTracking().FirstOrDefaultAsync(user => user.Email == AgentEmail, cancellationToken)
                            ?? await db.Users.AsNoTracking().OrderBy(user => user.Id).FirstOrDefaultAsync(cancellationToken);

                foreach (var issue in staleIssues)
                {
                    var todoColumn = todoColumns.FirstOrDefault(column => column.ProjectId == issue.ProjectId);
                    if (todoColumn is null) continue;

                    var oldColumnName = issue.Column?.Name ?? "In Progress";
                    var key = projectKeys.TryGetValue(issue.ProjectId, out var projectKey)
                        ? $"{projectKey}-{issue.Number}"
                        : $"#{issue.Id}";

                    issue.ColumnId = todoColumn.Id;
                    issue.UpdatedAtUtc = now;
                    issue.CompletedAtUtc = null;

                    if (actor is not null)
                    {
                        db.IssueHistories.Add(new IssueHistory
                        {
                            IssueId = issue.Id,
                            ActorId = actor.Id,
                            Field = "columnId",
                            FieldLabel = "状态",
                            OldValue = oldColumnName,
                            NewValue = todoColumn.Name,
                            CreatedAtUtc = now
                        });
                        db.Comments.Add(new Comment
                        {
                            IssueId = issue.Id,
                            AuthorId = actor.Id,
                            Body = $"[Agent Pilot 自动任务] 状态：{StatusName(oldColumnName)} → {StatusName(todoColumn.Name)}。该工单已超过 {hours} 小时未更新，由定时任务「超时未更新工单自动回退」自动刷回「{StatusName(todoColumn.Name)}」。",
                            CreatedAtUtc = now
                        });
                    }

                    affectedKeys.Add(key);
                }
            }

            var message = affectedKeys.Count > 0
                ? $"已将 {affectedKeys.Count} 个超过 {hours} 小时未更新的「进行中」工单刷回「待办」：{string.Join("、", affectedKeys)}"
                : $"没有超过 {hours} 小时未更新的「进行中」工单，本次无需处理";

            // 自动调度无变更时不写日志，避免每分钟刷屏；手动触发与有实际变更时保留记录。
            if (normalizedTrigger == "manual" || affectedKeys.Count > 0)
            {
                db.AutomationRunLogs.Add(new AutomationRunLog
                {
                    TaskKey = TaskKey,
                    Trigger = normalizedTrigger,
                    RanAtUtc = now,
                    AffectedCount = affectedKeys.Count,
                    Message = message
                });

                var excessIds = await db.AutomationRunLogs
                    .Where(log => log.TaskKey == TaskKey)
                    .OrderByDescending(log => log.Id)
                    .Skip(MaxLogEntries)
                    .Select(log => log.Id)
                    .ToListAsync(cancellationToken);
                if (excessIds.Count > 0)
                {
                    var oldLogs = await db.AutomationRunLogs.Where(log => excessIds.Contains(log.Id)).ToListAsync(cancellationToken);
                    db.AutomationRunLogs.RemoveRange(oldLogs);
                }
            }

            await db.SaveChangesAsync(cancellationToken);
            if (affectedKeys.Count > 0)
                logger?.LogInformation("Stale issue automation ({Trigger}) moved {Count} issues back to To Do.", normalizedTrigger, affectedKeys.Count);

            return new AutomationRunResultDto(true, affectedKeys.Count, message, affectedKeys, await GetStateAsync(cancellationToken));
        }
        finally
        {
            RunLock.Release();
        }
    }

    private async Task<AutomationSetting> LoadSettingAsync(CancellationToken cancellationToken)
    {
        var setting = await db.AutomationSettings.FirstOrDefaultAsync(
            item => item.Id == AutomationSetting.SingletonId, cancellationToken);
        if (setting is not null) return setting;

        setting = new AutomationSetting
        {
            Id = AutomationSetting.SingletonId,
            StaleIssueEnabled = true,
            StaleIssueThresholdHours = DefaultThresholdHours,
            UpdatedAtUtc = DateTime.UtcNow
        };
        db.AutomationSettings.Add(setting);
        await db.SaveChangesAsync(cancellationToken);
        return setting;
    }

    private Task<int> CountStaleIssuesAsync(int hours, DateTime now, CancellationToken cancellationToken)
    {
        var cutoff = now.AddHours(-hours);
        return db.Issues.AsNoTracking()
            .Where(issue => issue.Column!.Category == ColumnCategory.InProgress && issue.UpdatedAtUtc < cutoff)
            .CountAsync(cancellationToken);
    }
}
