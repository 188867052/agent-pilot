using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>
/// AP-211：Agent 管理服务。维护 Agent 实时状态（idle / working / stopped，心跳超时计算为 offline）、
/// 当前工单/任务与处理时长，并提供「页面下发指令（开始 / 结束 / 指令）→ Agent 拉取确认」的指令队列。
/// </summary>
public sealed class AgentManagementService(AppDbContext db)
{
    public const string StatusIdle = "idle";
    public const string StatusWorking = "working";
    public const string StatusStopped = "stopped";
    public const string StatusOffline = "offline";

    public const string CommandStart = "start";
    public const string CommandStop = "stop";
    public const string CommandInstruction = "instruction";

    public const string CommandPending = "pending";
    public const string CommandDelivered = "delivered";
    public const string CommandDone = "done";
    public const string CommandFailed = "failed";

    /// <summary>AP-281：Agent 心跳上报周期，要求 Agent 每 5 分钟上报一次工作状态。</summary>
    public static readonly TimeSpan HeartbeatInterval = TimeSpan.FromMinutes(5);

    /// <summary>超过该时间没有心跳的 Agent 在查询结果中显示为离线（AP-281：与上报周期一致，超过 5 分钟未上报即视为心跳超时）。</summary>
    public static readonly TimeSpan OfflineAfter = HeartbeatInterval;

    private static readonly string[] AgentStatuses = [StatusIdle, StatusWorking, StatusStopped];
    private static readonly string[] CommandTypes = [CommandStart, CommandStop, CommandInstruction];
    private static readonly string[] CommandStatuses = [CommandPending, CommandDelivered, CommandDone, CommandFailed];

    public async Task<IReadOnlyList<AgentDto>> ListAsync(string? search, CancellationToken cancellationToken)
    {
        var query = db.Agents.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(item =>
                item.Name.Contains(term) ||
                item.AgentType.Contains(term) ||
                (item.CurrentIssueKey != null && item.CurrentIssueKey.Contains(term)) ||
                (item.CurrentTask != null && item.CurrentTask.Contains(term)));
        }

        var agents = await query.OrderBy(item => item.Name).ToListAsync(cancellationToken);
        // AP-364：搜索词命中项目角色（或其旧类型别名）时，按归一后的项目角色精确收窄结果。
        if (!string.IsNullOrWhiteSpace(search))
        {
            var roleTerm = AgentProjectRoles.TryNormalize(search.Trim());
            if (roleTerm is not null)
            {
                agents = agents
                    .Where(item => string.Equals(AgentProjectRoles.TryNormalize(item.AgentType), roleTerm, StringComparison.Ordinal))
                    .ToList();
            }
        }
        var names = agents.Select(item => item.Name).ToList();
        var pending = names.Count == 0
            ? new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
            : await db.AgentCommands.AsNoTracking()
                .Where(item => names.Contains(item.AgentName) && item.Status == CommandPending)
                .GroupBy(item => item.AgentName)
                .Select(group => new { group.Key, Count = group.Count() })
                .ToDictionaryAsync(item => item.Key, item => item.Count, StringComparer.OrdinalIgnoreCase, cancellationToken);

        var now = DateTime.UtcNow;
        return agents
            .Select(agent => ToDto(agent, pending.TryGetValue(agent.Name, out var count) ? count : 0, now))
            .OrderByDescending(item => item.Status == StatusWorking)
            .ThenByDescending(item => item.Status == StatusIdle)
            .ThenBy(item => item.Name, StringComparer.Ordinal)
            .ToList();
    }

    /// <summary>
    /// AP-354：清理离线 Agent。删除所有「实时状态为 offline」的 Agent（非 stopped 且超过心跳周期未上报），
    /// 同时清理它们的心跳历史记录；Agent 指令记录按名称留存，不受影响。返回清理的 Agent 数量与名称。
    /// </summary>
    public async Task<PurgeOfflineAgentsResultDto> PurgeOfflineAsync(CancellationToken cancellationToken)
    {
        var agents = await db.Agents.ToListAsync(cancellationToken);
        var now = DateTime.UtcNow;
        var offline = agents.Where(agent => ComputeStatus(agent, now) == StatusOffline).ToList();
        if (offline.Count == 0)
            return new PurgeOfflineAgentsResultDto(0, Array.Empty<string>());

        var ids = offline.Select(agent => agent.Id).ToList();
        var heartbeats = await db.AgentHeartbeats.Where(item => ids.Contains(item.AgentId)).ToListAsync(cancellationToken);
        db.AgentHeartbeats.RemoveRange(heartbeats);
        db.Agents.RemoveRange(offline);
        await db.SaveChangesAsync(cancellationToken);
        return new PurgeOfflineAgentsResultDto(offline.Count, offline.Select(agent => agent.Name).OrderBy(name => name, StringComparer.Ordinal).ToList());
    }

    public async Task<AgentDto> RegisterAsync(RegisterAgentRequest request, int userId, CancellationToken cancellationToken)
    {
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length == 0)
            throw new DomainException("Agent 名称不能为空。");
        if (name.Length > 120)
            throw new DomainException("Agent 名称最多 120 个字符。");
        // AP-364：agentType 收敛为项目角色白名单（非法值拒绝，旧运行端类型与别名归一为对应项目角色）；未传取默认角色。
        var agentType = NormalizeAgentType(request.AgentType);

        var now = DateTime.UtcNow;
        var agent = await db.Agents.SingleOrDefaultAsync(item => item.Name == name, cancellationToken);
        if (agent is null)
        {
            agent = new Agent
            {
                Name = name,
                AgentType = agentType ?? AgentProjectRoles.Default,
                Status = StatusIdle,
                LastHeartbeatAtUtc = now,
                RegisteredByUserId = userId,
                CreatedAtUtc = now,
                UpdatedAtUtc = now
            };
            db.Agents.Add(agent);
        }
        else
        {
            // AP-364：未显式传角色时也把存量旧类型（WorkBuddy / General 等）兜底归一为项目角色。
            agent.AgentType = agentType ?? AgentProjectRoles.TryNormalize(agent.AgentType) ?? AgentProjectRoles.Default;
            if (agent.Status == StatusStopped) agent.Status = StatusIdle;
            agent.LastHeartbeatAtUtc = now;
            agent.UpdatedAtUtc = now;
        }

        await db.SaveChangesAsync(cancellationToken);
        var pending = await CountPendingAsync(agent.Name, cancellationToken);
        return ToDto(agent, pending, now);
    }

    /// <summary>Agent 心跳 / 状态上报：按需创建 Agent，更新状态、当前工单/任务、处理开始时间与心跳。</summary>
    public async Task<AgentDto> HeartbeatAsync(HeartbeatRequest request, int userId, CancellationToken cancellationToken)
    {
        var name = (request.Name ?? string.Empty).Trim();
        if (name.Length == 0)
            throw new DomainException("Agent 名称不能为空。");
        if (name.Length > 120)
            throw new DomainException("Agent 名称最多 120 个字符。");

        var now = DateTime.UtcNow;
        var agent = await db.Agents.SingleOrDefaultAsync(item => item.Name == name, cancellationToken);
        var created = agent is null;
        if (agent is null)
        {
            agent = new Agent
            {
                Name = name,
                AgentType = NormalizeAgentType(request.AgentType) ?? AgentProjectRoles.Default,
                Status = StatusIdle,
                LastHeartbeatAtUtc = now,
                RegisteredByUserId = userId,
                CreatedAtUtc = now,
                UpdatedAtUtc = now
            };
            db.Agents.Add(agent);
        }
        else
        {
            // AP-364：传了 agentType 则按项目角色白名单校验 / 归一；未传则把存量旧类型兜底归一为项目角色。
            var agentType = NormalizeAgentType(request.AgentType);
            agent.AgentType = agentType ?? AgentProjectRoles.TryNormalize(agent.AgentType) ?? AgentProjectRoles.Default;
        }

        var requestedStatus = NormalizeStatus(request.Status);
        var issueKey = request.CurrentIssueKey is null ? null : NormalizeOptional(request.CurrentIssueKey, 32);
        var task = request.CurrentTask is null ? null : NormalizeOptional(request.CurrentTask, 500);
        if (requestedStatus is null && (issueKey is not null || task is not null))
            requestedStatus = StatusWorking;
        var targetStatus = requestedStatus ?? (created ? StatusIdle : agent.Status);

        switch (targetStatus)
        {
            case StatusWorking:
                {
                    var previousIssue = agent.CurrentIssueKey;
                    var previousStatus = agent.Status;
                    agent.Status = StatusWorking;
                    if (request.CurrentIssueKey is not null) agent.CurrentIssueKey = issueKey;
                    if (request.CurrentTask is not null) agent.CurrentTask = task;
                    if (request.WorkStartedAtUtc is not null)
                        // AP-310：无时区标识的入参按 UTC 归一化，避免按服务器时区再偏移。
                        agent.WorkStartedAtUtc = UtcTime.Normalize(request.WorkStartedAtUtc.Value);
                    else if (previousStatus != StatusWorking || agent.WorkStartedAtUtc is null
                             || (issueKey is not null && !string.Equals(previousIssue, issueKey, StringComparison.OrdinalIgnoreCase)))
                        agent.WorkStartedAtUtc = now;
                    break;
                }
            case StatusIdle:
            case StatusStopped:
                agent.Status = targetStatus;
                agent.CurrentIssueKey = null;
                agent.CurrentTask = null;
                agent.WorkStartedAtUtc = null;
                break;
        }

        agent.LastHeartbeatAtUtc = now;
        agent.UpdatedAtUtc = now;
        await db.SaveChangesAsync(cancellationToken);

        // AP-281：每次心跳 / 状态上报都在 AgentHeartbeats 表落一条状态记录，保留上报历史。
        db.AgentHeartbeats.Add(new AgentHeartbeat
        {
            AgentId = agent.Id,
            AgentName = agent.Name,
            Status = agent.Status,
            CurrentIssueKey = agent.CurrentIssueKey,
            CurrentTask = agent.CurrentTask,
            WorkStartedAtUtc = agent.WorkStartedAtUtc,
            ReportedAtUtc = now
        });
        await db.SaveChangesAsync(cancellationToken);

        var pending = await CountPendingAsync(agent.Name, cancellationToken);
        return ToDto(agent, pending, now);
    }

    /// <summary>
    /// AP-281：心跳检测接口。检查 Agent 是否按 <see cref="HeartbeatInterval"/>（每 5 分钟一次）上报工作状态：
    /// 返回最后心跳时间、距上次心跳秒数、下次应上报时间、是否心跳超时与已超时秒数；name 为空时检测全部 Agent。
    /// </summary>
    public async Task<AgentHeartbeatCheckDto> CheckHeartbeatsAsync(string? name, CancellationToken cancellationToken)
    {
        var query = db.Agents.AsNoTracking().AsQueryable();
        string? trimmed = null;
        if (!string.IsNullOrWhiteSpace(name))
        {
            trimmed = name.Trim();
            query = query.Where(item => item.Name == trimmed);
        }

        var agents = await query.OrderBy(item => item.Name).ToListAsync(cancellationToken);
        if (trimmed is not null && agents.Count == 0)
            throw new DomainException($"Agent「{trimmed}」不存在，请先登记 Agent。", StatusCodes.Status404NotFound);

        var now = DateTime.UtcNow;
        var items = agents.Select(agent =>
        {
            var status = ComputeStatus(agent, now);
            var since = Math.Max(0, (long)(now - agent.LastHeartbeatAtUtc).TotalSeconds);
            var dueAt = agent.LastHeartbeatAtUtc + HeartbeatInterval;
            var overdue = status != StatusStopped && now > dueAt;
            var overdueSeconds = overdue ? Math.Max(0, (long)(now - dueAt).TotalSeconds) : 0;
            return new AgentHeartbeatCheckItemDto(
                agent.Id,
                agent.Name,
                AgentProjectRoles.TryNormalize(agent.AgentType) ?? AgentProjectRoles.Default,
                status,
                agent.CurrentIssueKey,
                agent.CurrentTask,
                agent.LastHeartbeatAtUtc,
                since,
                dueAt,
                overdue,
                overdueSeconds);
        }).ToList();

        return new AgentHeartbeatCheckDto(
            now,
            (int)HeartbeatInterval.TotalSeconds,
            items.Count,
            items.Count(item => item.Status is not (StatusOffline or StatusStopped)),
            items.Count(item => item.HeartbeatOverdue),
            items.Count(item => item.Status == StatusStopped),
            items);
    }

    /// <summary>
    /// AP-282：活跃 Agent 列表（MCP 设置页「活跃 Agent」面板）。返回每个 Agent 的 id、名称、类型、实时状态、
    /// 最后上报（心跳）时间、距上次上报秒数、下次应上报时间、是否心跳超时、当前工单及其标题、当前任务、
    /// 已处理时长与待领取指令数；按工作中 → 空闲 → 离线 → 已停止排序，便于一眼看到正在工作的 Agent。
    /// </summary>
    public async Task<ActiveAgentListDto> ListActiveAgentsAsync(CancellationToken cancellationToken)
    {
        var agents = await db.Agents.AsNoTracking().ToListAsync(cancellationToken);
        var names = agents.Select(item => item.Name).ToList();
        var pending = names.Count == 0
            ? new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase)
            : await db.AgentCommands.AsNoTracking()
                .Where(item => names.Contains(item.AgentName) && item.Status == CommandPending)
                .GroupBy(item => item.AgentName)
                .Select(group => new { group.Key, Count = group.Count() })
                .ToDictionaryAsync(item => item.Key, item => item.Count, StringComparer.OrdinalIgnoreCase, cancellationToken);
        var issueTitles = await LoadIssueTitlesAsync(
            agents.Where(item => !string.IsNullOrWhiteSpace(item.CurrentIssueKey)).Select(item => item.CurrentIssueKey!).Distinct().ToList(),
            cancellationToken);

        var now = DateTime.UtcNow;
        var items = agents.Select(agent =>
        {
            var status = ComputeStatus(agent, now);
            var since = Math.Max(0, (long)(now - agent.LastHeartbeatAtUtc).TotalSeconds);
            var dueAt = agent.LastHeartbeatAtUtc + HeartbeatInterval;
            var overdue = status != StatusStopped && now > dueAt;
            var overdueSeconds = overdue ? Math.Max(0, (long)(now - dueAt).TotalSeconds) : 0;
            long durationSeconds = 0;
            if (status == StatusWorking && agent.WorkStartedAtUtc is not null)
                durationSeconds = Math.Max(0, (long)(now - agent.WorkStartedAtUtc.Value).TotalSeconds);
            string? issueTitle = null;
            if (!string.IsNullOrWhiteSpace(agent.CurrentIssueKey))
                issueTitles.TryGetValue(agent.CurrentIssueKey, out issueTitle);
            return new ActiveAgentDto(
                agent.Id,
                agent.Name,
                AgentProjectRoles.TryNormalize(agent.AgentType) ?? AgentProjectRoles.Default,
                status,
                agent.CurrentIssueKey,
                issueTitle,
                agent.CurrentTask,
                agent.WorkStartedAtUtc,
                durationSeconds,
                agent.LastHeartbeatAtUtc,
                since,
                dueAt,
                overdue,
                overdueSeconds,
                pending.TryGetValue(agent.Name, out var count) ? count : 0);
        })
        .OrderBy(item => ActivityRank(item.Status))
        .ThenBy(item => item.Name, StringComparer.Ordinal)
        .ToList();

        return new ActiveAgentListDto(
            now,
            (int)HeartbeatInterval.TotalSeconds,
            items.Count,
            items.Count(item => item.Status is not (StatusOffline or StatusStopped)),
            items.Count(item => item.Status == StatusWorking),
            items.Count(item => item.Status == StatusIdle),
            items.Count(item => item.Status == StatusOffline),
            items.Count(item => item.Status == StatusStopped),
            items);
    }

    /// <summary>AP-282：活跃 Agent 列表排序权重（工作中 → 空闲 → 离线 → 已停止）。</summary>
    private static int ActivityRank(string status) => status switch
    {
        StatusWorking => 0,
        StatusIdle => 1,
        StatusOffline => 2,
        _ => 3
    };

    /// <summary>AP-282：把 Agent 当前工单编号（如 AP-282）批量解析为工单标题，用于活跃 Agent 列表展示。</summary>
    private async Task<Dictionary<string, string>> LoadIssueTitlesAsync(IReadOnlyList<string> keys, CancellationToken cancellationToken)
    {
        var titles = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        var parsed = new List<(string ProjectKey, int Number)>();
        foreach (var key in keys)
        {
            var separator = key.LastIndexOf('-');
            if (separator <= 0 || !int.TryParse(key[(separator + 1)..], out var number)) continue;
            parsed.Add((key[..separator], number));
        }
        if (parsed.Count == 0) return titles;

        var projectKeys = parsed.Select(item => item.ProjectKey).Distinct().ToList();
        var numbers = parsed.Select(item => item.Number).Distinct().ToList();
        var rows = await db.Issues.AsNoTracking()
            .Where(issue => issue.Project != null && projectKeys.Contains(issue.Project.Key) && numbers.Contains(issue.Number))
            .Select(issue => new { ProjectKey = issue.Project!.Key, issue.Number, issue.Title })
            .ToListAsync(cancellationToken);
        foreach (var row in rows)
            titles[row.ProjectKey + "-" + row.Number] = row.Title;
        return titles;
    }

    public async Task<IReadOnlyList<AgentCommandDto>> ListCommandsAsync(
        string? agentName,
        string? status,
        int limit,
        CancellationToken cancellationToken)
    {
        var query = db.AgentCommands.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(agentName))
        {
            var name = agentName.Trim();
            query = query.Where(item => item.AgentName == name);
        }
        if (!string.IsNullOrWhiteSpace(status))
        {
            var normalized = NormalizeCommandStatus(status);
            query = query.Where(item => item.Status == normalized);
        }

        var take = Math.Clamp(limit <= 0 ? 50 : limit, 1, 200);
        var commands = await query
            .OrderByDescending(item => item.CreatedAtUtc)
            .ThenByDescending(item => item.Id)
            .Take(take)
            .ToListAsync(cancellationToken);
        return commands.Select(ToCommandDto).ToList();
    }

    /// <summary>
    /// AP-279：Agent 指令记录分页查询：支持按 Agent / 状态筛选、按关键词搜索（Agent 名称、指令内容、执行结果），
    /// 以及按时间（默认倒序）/ Agent / 指令类型 / 状态排序；分页归一化复用 <see cref="Paging"/>。
    /// </summary>
    public async Task<AgentCommandPageDto> QueryCommandsAsync(
        string? search,
        string? agentName,
        string? status,
        string? sortBy,
        string? sortDir,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var query = db.AgentCommands.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(agentName))
        {
            var name = agentName.Trim();
            query = query.Where(item => item.AgentName == name);
        }
        if (!string.IsNullOrWhiteSpace(status))
        {
            var normalized = NormalizeCommandStatus(status);
            query = query.Where(item => item.Status == normalized);
        }
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(item =>
                item.AgentName.Contains(term) ||
                item.CommandType.Contains(term) ||
                item.Status.Contains(term) ||
                (item.Message != null && item.Message.Contains(term)) ||
                (item.Result != null && item.Result.Contains(term)));
        }

        var ascending = string.Equals(sortDir, "asc", StringComparison.OrdinalIgnoreCase);
        var ordered = (sortBy ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "agent" or "agentname" => ascending ? query.OrderBy(item => item.AgentName) : query.OrderByDescending(item => item.AgentName),
            "type" or "commandtype" => ascending ? query.OrderBy(item => item.CommandType) : query.OrderByDescending(item => item.CommandType),
            "status" => ascending ? query.OrderBy(item => item.Status) : query.OrderByDescending(item => item.Status),
            _ => ascending ? query.OrderBy(item => item.CreatedAtUtc) : query.OrderByDescending(item => item.CreatedAtUtc)
        };
        // 同值时按 Id 倒序，保证翻页顺序稳定。
        ordered = ordered.ThenByDescending(item => item.Id);

        var (current, size) = Paging.Normalize(page, pageSize);
        var total = await ordered.CountAsync(cancellationToken);
        var items = await ordered
            .Skip(Paging.Skip(current, size))
            .Take(size)
            .ToListAsync(cancellationToken);
        return new AgentCommandPageDto(
            items.Select(ToCommandDto).ToList(),
            total,
            current,
            size,
            Paging.TotalPages(total, size));
    }

    public async Task<AgentCommandDto> CreateCommandAsync(
        CreateAgentCommandRequest request,
        int userId,
        CancellationToken cancellationToken)
    {
        var agentName = (request.AgentName ?? string.Empty).Trim();
        if (agentName.Length == 0)
            throw new DomainException("Agent 名称不能为空。");
        var commandType = (request.CommandType ?? string.Empty).Trim().ToLowerInvariant();
        if (!CommandTypes.Contains(commandType))
            throw new DomainException($"指令类型无效：{request.CommandType}。可选值：start / stop / instruction。");

        var message = (request.Message ?? string.Empty).Trim();
        if (message.Length > 1000)
            throw new DomainException("指令内容最多 1000 个字符。");
        if (commandType == CommandInstruction && message.Length == 0)
            throw new DomainException("发送指令时必须填写指令内容。");
        if (message.Length == 0)
            message = commandType == CommandStart ? "开始工作" : "结束工作";

        var agent = await db.Agents.AsNoTracking().SingleOrDefaultAsync(item => item.Name == agentName, cancellationToken);
        if (agent is null)
            throw new DomainException($"Agent「{agentName}」不存在，请先登记 Agent。", StatusCodes.Status404NotFound);

        var entity = new AgentCommand
        {
            AgentName = agent.Name,
            CommandType = commandType,
            Message = message,
            Status = CommandPending,
            CreatedByUserId = userId,
            CreatedAtUtc = DateTime.UtcNow
        };
        db.AgentCommands.Add(entity);
        await db.SaveChangesAsync(cancellationToken);
        return ToCommandDto(entity);
    }

    public async Task<AgentCommandDto> AckCommandAsync(
        long commandId,
        AckAgentCommandRequest request,
        int userId,
        CancellationToken cancellationToken)
    {
        var now = DateTime.UtcNow;
        var command = await db.AgentCommands.SingleOrDefaultAsync(item => item.Id == commandId, cancellationToken)
            ?? throw new DomainException("指令不存在。", StatusCodes.Status404NotFound);
        var status = string.IsNullOrWhiteSpace(request.Status) ? CommandDone : NormalizeCommandStatus(request.Status);
        if (status == CommandPending)
            throw new DomainException("确认指令时状态只能是 delivered / done / failed。");

        var result = request.Result is null ? null : NormalizeOptional(request.Result, 1000);
        command.Status = status;
        command.ConsumedAtUtc ??= now;
        if (status is CommandDone or CommandFailed)
        {
            command.CompletedAtUtc ??= now;
            if (result is not null || status == CommandFailed) command.Result = result;
        }

        if (status == CommandDone && command.CommandType is CommandStart or CommandStop)
        {
            var agent = await db.Agents.SingleOrDefaultAsync(item => item.Name == command.AgentName, cancellationToken);
            if (agent is not null)
            {
                if (command.CommandType == CommandStart)
                {
                    if (agent.Status == StatusStopped) agent.Status = StatusIdle;
                }
                else
                {
                    agent.Status = StatusStopped;
                    agent.CurrentIssueKey = null;
                    agent.CurrentTask = null;
                    agent.WorkStartedAtUtc = null;
                }
                agent.LastHeartbeatAtUtc = now;
                agent.UpdatedAtUtc = now;
            }
        }

        await db.SaveChangesAsync(cancellationToken);
        return ToCommandDto(command);
    }

    private async Task<int> CountPendingAsync(string agentName, CancellationToken cancellationToken)
        => await db.AgentCommands.AsNoTracking()
            .CountAsync(item => item.AgentName == agentName && item.Status == CommandPending, cancellationToken);

    /// <summary>AP-281：按最后心跳时间计算实时状态（已停止保持 stopped；超过心跳周期未上报即 offline）。</summary>
    private static string ComputeStatus(Agent agent, DateTime now)
        => agent.Status == StatusStopped
            ? StatusStopped
            : (now - agent.LastHeartbeatAtUtc > OfflineAfter ? StatusOffline : agent.Status);

    private static AgentDto ToDto(Agent agent, int pendingCommands, DateTime now)
    {
        var computedStatus = ComputeStatus(agent, now);
        long durationSeconds = 0;
        if (computedStatus == StatusWorking && agent.WorkStartedAtUtc is not null)
            durationSeconds = Math.Max(0, (long)(now - agent.WorkStartedAtUtc.Value).TotalSeconds);
        return new AgentDto(
            agent.Id,
            agent.Name,
            AgentProjectRoles.TryNormalize(agent.AgentType) ?? AgentProjectRoles.Default,
            computedStatus,
            agent.CurrentIssueKey,
            agent.CurrentTask,
            agent.WorkStartedAtUtc,
            durationSeconds,
            agent.LastHeartbeatAtUtc,
            agent.UpdatedAtUtc,
            pendingCommands);
    }

    private static AgentCommandDto ToCommandDto(AgentCommand command)
        => new(
            command.Id,
            command.AgentName,
            command.CommandType,
            command.Message,
            command.Status,
            command.CreatedByUserId,
            command.CreatedAtUtc,
            command.ConsumedAtUtc,
            command.CompletedAtUtc,
            command.Result);

    /// <summary>
    /// AP-364：agentType 校验与归一。空值返回 null（由调用方取默认项目角色）；合法项目角色 / 旧类型别名归一为
    /// 白名单写法；其余非法值抛 <see cref="DomainException"/> 拒绝。
    /// </summary>
    private static string? NormalizeAgentType(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        return AgentProjectRoles.Normalize(value);
    }

    private static string? NormalizeStatus(string? value)
    {
        if (string.IsNullOrWhiteSpace(value)) return null;
        var normalized = value.Trim().ToLowerInvariant();
        if (!AgentStatuses.Contains(normalized))
            throw new DomainException($"Agent 状态无效：{value}。可选值：idle / working / stopped。");
        return normalized;
    }

    private static string NormalizeCommandStatus(string? value)
    {
        var normalized = (value ?? string.Empty).Trim().ToLowerInvariant();
        if (!CommandStatuses.Contains(normalized))
            throw new DomainException($"指令状态无效：{value}。可选值：pending / delivered / done / failed。");
        return normalized;
    }

    private static string? NormalizeOptional(string value, int maxLength)
    {
        var trimmed = value.Trim();
        if (trimmed.Length == 0) return null;
        if (trimmed.Length > maxLength)
            throw new DomainException($"字段长度不能超过 {maxLength} 个字符。");
        return trimmed;
    }
}
