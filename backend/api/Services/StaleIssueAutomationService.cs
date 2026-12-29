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
/// AP-304：只看 UpdatedAtUtc 会把「只发心跳不写 issue」的长任务误判超时——回退前再检查活跃信号：
/// ① Agent 在宽限窗口内有心跳且 CurrentIssueKey 指向该工单（心跳即「处理中锁定」）；
/// ② 该工单在宽限窗口内有 Agent 处理活动日志（report_agent_activity）。窗口由系统变量
/// staleIssue.heartbeatGraceMinutes 配置（默认 10 分钟，1~120）。
/// </summary>
public sealed class StaleIssueAutomationService(AppDbContext db, ILogger<StaleIssueAutomationService>? logger = null)
{
    public const string TaskKey = "stale-issue-revert";
    public const int DefaultThresholdHours = 3;
    public const int MinThresholdHours = 1;
    public const int MaxThresholdHours = 720;
    /// <summary>AP-304：Agent 活跃宽限窗口（分钟）的系统变量键与默认值 / 取值范围。</summary>
    public const string HeartbeatGraceMinutesKey = "staleIssue.heartbeatGraceMinutes";
    public const int DefaultHeartbeatGraceMinutes = 10;
    public const int MinHeartbeatGraceMinutes = 1;
    public const int MaxHeartbeatGraceMinutes = 120;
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
            // AP-304：宽限窗口内的活跃工单（心跳锁定 / 处理活动）不参与回退。
            var graceMinutes = await GetHeartbeatGraceMinutesAsync(cancellationToken);
            var activeIssues = await LoadActiveIssuesAsync(now.AddMinutes(-graceMinutes), cancellationToken);
            var staleIssues = await db.Issues
                .Include(issue => issue.Column)
                .Where(issue => issue.Column!.Category == ColumnCategory.InProgress && issue.UpdatedAtUtc < cutoff)
                .OrderBy(issue => issue.UpdatedAtUtc)
                .ThenBy(issue => issue.Id)
                .ToListAsync(cancellationToken);

            var affectedKeys = new List<string>();
            var skippedActive = new List<string>();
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
                    var key = projectKeys.TryGetValue(issue.ProjectId, out var projectKey)
                        ? $"{projectKey}-{issue.Number}"
                        : $"#{issue.Id}";

                    // AP-304：Agent 心跳仍指向该工单（处理中锁定）或近期有处理活动 → 跳过回退。
                    if (activeIssues.TryGetValue(key, out var active))
                    {
                        skippedActive.Add($"{key}（{active.Reason}）");
                        continue;
                    }

                    var todoColumn = todoColumns.FirstOrDefault(column => column.ProjectId == issue.ProjectId);
                    if (todoColumn is null) continue;

                    var oldColumnName = issue.Column?.Name ?? "In Progress";
                    var lastActivityUtc = issue.UpdatedAtUtc;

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
                            // AP-304：回退评论写明原因（超过阈值未更新且宽限窗口内无 Agent 心跳/处理活动）与最近活动时间，便于追溯。
                            Body = $"[Agent Pilot 自动任务] 状态：{StatusName(oldColumnName)} → {StatusName(todoColumn.Name)}。该工单已超过 {hours} 小时未更新，且在最近 {graceMinutes} 分钟内无 Agent 心跳或处理活动（最近活动时间 {lastActivityUtc:yyyy-MM-dd HH:mm:ss} UTC），由定时任务「超时未更新工单自动回退」自动刷回「{StatusName(todoColumn.Name)}」。",
                            CreatedAtUtc = now
                        });
                    }

                    affectedKeys.Add(key);
                }
            }

            var messageParts = new List<string>();
            if (affectedKeys.Count > 0)
                messageParts.Add($"已将 {affectedKeys.Count} 个超过 {hours} 小时未更新的「进行中」工单刷回「待办」：{string.Join("、", affectedKeys)}");
            if (skippedActive.Count > 0)
                messageParts.Add($"另有 {skippedActive.Count} 个超过 {hours} 小时未更新但 Agent 仍活跃（宽限 {graceMinutes} 分钟，心跳 / 处理活动），已跳过：{string.Join("、", skippedActive)}");
            var message = messageParts.Count > 0
                ? string.Join("；", messageParts)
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

    /// <summary>AP-304：读取宽限窗口（分钟）系统变量 staleIssue.heartbeatGraceMinutes；缺省或非法值回退默认 10 分钟，并夹在 1~120。</summary>
    public async Task<int> GetHeartbeatGraceMinutesAsync(CancellationToken cancellationToken = default)
    {
        var raw = await db.SystemVariables.AsNoTracking()
            .Where(variable => variable.Key == HeartbeatGraceMinutesKey)
            .Select(variable => variable.Value)
            .FirstOrDefaultAsync(cancellationToken);
        return int.TryParse((raw ?? string.Empty).Trim(), out var minutes)
            ? Math.Clamp(minutes, MinHeartbeatGraceMinutes, MaxHeartbeatGraceMinutes)
            : DefaultHeartbeatGraceMinutes;
    }

    /// <summary>
    /// AP-304：宽限窗口内的活跃工单（键为工单编号如 AP-123，值为最近活跃时间与原因）：
    /// ① Agent 心跳在窗口内且 CurrentIssueKey 指向该工单（心跳即「处理中锁定」）；
    /// ② 该工单在窗口内有 Agent 处理活动日志（StartedAt / FinishedAt / Created 任一落在窗口内）。
    /// 同一工单多个信号时取时间最新的一条作为原因。
    /// </summary>
    private async Task<Dictionary<string, (DateTime AtUtc, string Reason)>> LoadActiveIssuesAsync(DateTime activeSinceUtc, CancellationToken cancellationToken)
    {
        var result = new Dictionary<string, (DateTime AtUtc, string Reason)>(StringComparer.OrdinalIgnoreCase);

        var heartbeats = await db.Agents.AsNoTracking()
            .Where(agent => agent.LastHeartbeatAtUtc >= activeSinceUtc && agent.CurrentIssueKey != null && agent.CurrentIssueKey != "")
            .Select(agent => new { agent.Name, agent.CurrentIssueKey, agent.LastHeartbeatAtUtc })
            .ToListAsync(cancellationToken);
        foreach (var agent in heartbeats)
        {
            var key = (agent.CurrentIssueKey ?? string.Empty).Trim();
            if (key.Length == 0) continue;
            var reason = $"{agent.Name} 心跳活跃（{agent.LastHeartbeatAtUtc:yyyy-MM-dd HH:mm:ss} UTC，处理中锁定）";
            if (!result.TryGetValue(key, out var existing) || agent.LastHeartbeatAtUtc > existing.AtUtc)
                result[key] = (agent.LastHeartbeatAtUtc, reason);
        }

        var activities = await db.AgentActivityLogs.AsNoTracking()
            .Where(log => log.IssueKey != null && log.IssueKey != ""
                && (log.FinishedAtUtc >= activeSinceUtc || log.StartedAtUtc >= activeSinceUtc || log.CreatedAtUtc >= activeSinceUtc))
            .Select(log => new { log.AgentName, log.IssueKey, log.FinishedAtUtc, log.StartedAtUtc, log.CreatedAtUtc })
            .ToListAsync(cancellationToken);
        foreach (var activity in activities)
        {
            var key = (activity.IssueKey ?? string.Empty).Trim();
            if (key.Length == 0) continue;
            var atUtc = activity.FinishedAtUtc;
            if (activity.StartedAtUtc > atUtc) atUtc = activity.StartedAtUtc;
            if (activity.CreatedAtUtc > atUtc) atUtc = activity.CreatedAtUtc;
            if (atUtc < activeSinceUtc) continue;
            if (!result.TryGetValue(key, out var existing) || atUtc > existing.AtUtc)
                result[key] = (atUtc, $"{activity.AgentName} 处理活动（{atUtc:yyyy-MM-dd HH:mm:ss} UTC）");
        }

        return result;
    }

    /// <summary>AP-304：待回退数量 = 超时未更新的 In Progress 工单扣除宽限窗口内 Agent 仍活跃（心跳锁定 / 处理活动）的工单。</summary>
    private async Task<int> CountStaleIssuesAsync(int hours, DateTime now, CancellationToken cancellationToken)
    {
        var cutoff = now.AddHours(-hours);
        var graceMinutes = await GetHeartbeatGraceMinutesAsync(cancellationToken);
        var activeIssues = await LoadActiveIssuesAsync(now.AddMinutes(-graceMinutes), cancellationToken);
        var stale = await db.Issues.AsNoTracking()
            .Where(issue => issue.Column!.Category == ColumnCategory.InProgress && issue.UpdatedAtUtc < cutoff)
            .Select(issue => new { issue.ProjectId, issue.Number })
            .ToListAsync(cancellationToken);
        if (stale.Count == 0) return 0;
        if (activeIssues.Count == 0) return stale.Count;

        var projectIds = stale.Select(issue => issue.ProjectId).Distinct().ToList();
        var projectKeys = await db.Projects.AsNoTracking()
            .Where(project => projectIds.Contains(project.Id))
            .ToDictionaryAsync(project => project.Id, project => project.Key, cancellationToken);
        return stale.Count(issue =>
            !(projectKeys.TryGetValue(issue.ProjectId, out var projectKey)
              && activeIssues.ContainsKey($"{projectKey}-{issue.Number}")));
    }
}
