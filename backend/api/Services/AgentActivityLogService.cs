using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>AP-220：Agent 处理日志的登记、搜索、排序与分页查询。</summary>
public sealed class AgentActivityLogService(AppDbContext db)
{
    public async Task<AgentActivityLogPageDto> QueryAsync(
        string? search,
        string? sortBy,
        string? sortDir,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var query = db.AgentActivityLogs.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(item =>
                item.ProjectName.Contains(term) ||
                item.AgentName.Contains(term) ||
                (item.IssueKey != null && item.IssueKey.Contains(term)) ||
                (item.Summary != null && item.Summary.Contains(term)));
        }

        var ascending = string.Equals(sortDir, "asc", StringComparison.OrdinalIgnoreCase);
        query = (sortBy ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "agent" or "agentname" => ascending ? query.OrderBy(item => item.AgentName) : query.OrderByDescending(item => item.AgentName),
            "project" or "projectname" => ascending ? query.OrderBy(item => item.ProjectName) : query.OrderByDescending(item => item.ProjectName),
            "startedat" => ascending ? query.OrderBy(item => item.StartedAtUtc) : query.OrderByDescending(item => item.StartedAtUtc),
            "finishedat" => ascending ? query.OrderBy(item => item.FinishedAtUtc) : query.OrderByDescending(item => item.FinishedAtUtc),
            _ => ascending ? query.OrderBy(item => item.ProcessedAtUtc) : query.OrderByDescending(item => item.ProcessedAtUtc)
        };

        // AP-277：分页归一化走公共 Paging。
        var (current, size) = Paging.Normalize(page, pageSize);
        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .Skip(Paging.Skip(current, size))
            .Take(size)
            .Select(item => new AgentActivityLogDto(
                item.Id,
                item.ProjectName,
                item.AgentName,
                item.IssueKey,
                item.ProcessedAtUtc,
                item.StartedAtUtc,
                item.FinishedAtUtc,
                item.Summary,
                item.CreatedAtUtc))
            .ToListAsync(cancellationToken);
        var totalPages = Paging.TotalPages(total, size);
        return new AgentActivityLogPageDto(items, total, current, size, totalPages);
    }

    public async Task<AgentActivityLogDto> AddAsync(
        CreateAgentActivityLogRequest request,
        int userId,
        CancellationToken cancellationToken)
    {
        var projectName = (request.ProjectName ?? string.Empty).Trim();
        if (projectName.Length == 0)
            throw new DomainException("项目名称不能为空。", StatusCodes.Status400BadRequest);
        var agentName = (request.AgentName ?? string.Empty).Trim();
        if (agentName.Length == 0)
            throw new DomainException("Agent 名称不能为空。", StatusCodes.Status400BadRequest);
        // AP-310：先按公共规则归一化（无时区标识按 UTC，Local 转 UTC）再校验先后。
        var started = UtcTime.Normalize(request.StartedAtUtc);
        var finished = UtcTime.Normalize(request.FinishedAtUtc);
        if (finished < started)
            throw new DomainException("结束时间不能早于开始时间。", StatusCodes.Status400BadRequest);
        var entity = new AgentActivityLog
        {
            ProjectName = projectName,
            AgentName = agentName,
            IssueKey = string.IsNullOrWhiteSpace(request.IssueKey) ? null : request.IssueKey.Trim(),
            ProcessedAtUtc = finished > DateTime.UtcNow ? finished : DateTime.UtcNow,
            StartedAtUtc = started,
            FinishedAtUtc = finished,
            Summary = string.IsNullOrWhiteSpace(request.Summary) ? null : request.Summary.Trim(),
            ReportedByUserId = userId,
            CreatedAtUtc = DateTime.UtcNow
        };
        db.AgentActivityLogs.Add(entity);
        await db.SaveChangesAsync(cancellationToken);
        return new AgentActivityLogDto(
            entity.Id, entity.ProjectName, entity.AgentName, entity.IssueKey,
            entity.ProcessedAtUtc, entity.StartedAtUtc, entity.FinishedAtUtc, entity.Summary, entity.CreatedAtUtc);
    }
}
