using System.Text.RegularExpressions;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Services;

/// <summary>AP-219：Release 发布日志的登记、搜索、排序与分页查询。</summary>
public sealed class ReleaseLogService(AppDbContext db)
{
    // AP-266：release 工单编号格式（项目标识-数字，如 AP-123）。
    private static readonly Regex TicketKeyPattern = new("^[A-Z][A-Z0-9]{0,19}-\\d{1,9}$", RegexOptions.Compiled);

    // AP-319：工单编号归一化与校验，新增与回填共用同一口径。
    private static string? NormalizeTicketKey(string? value)
    {
        var key = TextValue.OrNull(value)?.ToUpperInvariant();
        if (key is not null && (key.Length > 64 || !TicketKeyPattern.IsMatch(key)))
            throw new DomainException("Release 工单编号格式不正确，应为 <项目标识>-<编号>（如 AP-123）。", StatusCodes.Status400BadRequest);
        return key;
    }

    /// <summary>AP-319：回填已登记 Release 日志的 Release 工单编号；SaveChangesAsync 自动失效 Logs 读缓存。</summary>
    /// <summary>AP-362：取日志所属项目名称（供控制器做项目管理员权限校验）；日志不存在时抛 404。</summary>
    public async Task<string> GetProjectNameAsync(int id, CancellationToken cancellationToken)
        => await db.ReleaseLogs.AsNoTracking()
            .Where(item => item.Id == id)
            .Select(item => item.ProjectName)
            .FirstOrDefaultAsync(cancellationToken)
            ?? throw new DomainException("Release 日志不存在。", StatusCodes.Status404NotFound);

    public async Task<ReleaseLogDto> UpdateTicketKeyAsync(
        int id,
        string? ticketKey,
        CancellationToken cancellationToken)
    {
        var entity = await db.ReleaseLogs.FirstOrDefaultAsync(item => item.Id == id, cancellationToken)
            ?? throw new DomainException("Release 日志不存在。", StatusCodes.Status404NotFound);
        entity.ReleaseTicketKey = NormalizeTicketKey(ticketKey);
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(entity);
    }

    private static ReleaseLogDto ToDto(ReleaseLog entity) => new(
        entity.Id, entity.ProjectName, entity.ReleaseId, entity.PackageSizeBytes,
        entity.StartedAtUtc, entity.FinishedAtUtc, entity.CreatedAtUtc, entity.UnavailableMs,
        entity.Environment, entity.ReleaseTicketKey);

    public async Task<ReleaseLogPageDto> QueryAsync(
        string? search,
        string? sortBy,
        string? sortDir,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var query = db.ReleaseLogs.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            // AP-266：搜索同时覆盖环境与 release 工单编号。
            query = query.Where(item => item.ProjectName.Contains(term) ||
                                        (item.ReleaseId != null && item.ReleaseId.Contains(term)) ||
                                        (item.Environment != null && item.Environment.Contains(term)) ||
                                        (item.ReleaseTicketKey != null && item.ReleaseTicketKey.Contains(term)));
        }

        var ascending = string.Equals(sortDir, "asc", StringComparison.OrdinalIgnoreCase);
        query = (sortBy ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "project" => ascending ? query.OrderBy(item => item.ProjectName) : query.OrderByDescending(item => item.ProjectName),
            "environment" => ascending ? query.OrderBy(item => item.Environment) : query.OrderByDescending(item => item.Environment),
            "ticket" => ascending ? query.OrderBy(item => item.ReleaseTicketKey) : query.OrderByDescending(item => item.ReleaseTicketKey),
            "packagesize" => ascending ? query.OrderBy(item => item.PackageSizeBytes) : query.OrderByDescending(item => item.PackageSizeBytes),
            "finishedat" => ascending ? query.OrderBy(item => item.FinishedAtUtc) : query.OrderByDescending(item => item.FinishedAtUtc),
            // AP-219 返工：耗时 = 结束时间 - 开始时间，支持按耗时升/降序排序。
            "duration" => ascending
                ? query.OrderBy(item => EF.Functions.DateDiffMillisecond(item.StartedAtUtc, item.FinishedAtUtc))
                : query.OrderByDescending(item => EF.Functions.DateDiffMillisecond(item.StartedAtUtc, item.FinishedAtUtc)),
            // AP-254：网站不可用时间（发布重启到健康检查通过的实测停机时长），支持升/降序排序。
            "unavailable" => ascending
                ? query.OrderBy(item => item.UnavailableMs)
                : query.OrderByDescending(item => item.UnavailableMs),
            "releaseid" => ascending ? query.OrderBy(item => item.ReleaseId) : query.OrderByDescending(item => item.ReleaseId),
            _ => ascending ? query.OrderBy(item => item.StartedAtUtc) : query.OrderByDescending(item => item.StartedAtUtc)
        };

        // AP-277：分页归一化走公共 Paging。
        var (current, size) = Paging.Normalize(page, pageSize);
        var total = await query.CountAsync(cancellationToken);
        var items = await query
            .Skip(Paging.Skip(current, size))
            .Take(size)
            .Select(item => new ReleaseLogDto(
                item.Id,
                item.ProjectName,
                item.ReleaseId,
                item.PackageSizeBytes,
                item.StartedAtUtc,
                item.FinishedAtUtc,
                item.CreatedAtUtc,
                item.UnavailableMs,
                item.Environment,
                item.ReleaseTicketKey))
            .ToListAsync(cancellationToken);
        var totalPages = Paging.TotalPages(total, size);
        return new ReleaseLogPageDto(items, total, current, size, totalPages);
    }

    public async Task<ReleaseLogDto> AddAsync(
        CreateReleaseLogRequest request,
        int userId,
        CancellationToken cancellationToken)
    {
        var projectName = (request.ProjectName ?? string.Empty).Trim();
        if (projectName.Length == 0)
            throw new DomainException("项目名称不能为空。", StatusCodes.Status400BadRequest);
        if (request.PackageSizeBytes < 0)
            throw new DomainException("包大小不能为负数。", StatusCodes.Status400BadRequest);
        // AP-310：先归一化再比较/计算——无时区标识的入参按 UTC 处理（原先 Unspecified 直接 ToUniversalTime() 会被按 +08 多减 8 小时）。
        var startedAtUtc = UtcTime.Normalize(request.StartedAtUtc);
        var finishedAtUtc = UtcTime.Normalize(request.FinishedAtUtc);
        if (finishedAtUtc < startedAtUtc)
            throw new DomainException("结束时间不能早于开始时间。", StatusCodes.Status400BadRequest);
        if (request.UnavailableMs is < 0)
            throw new DomainException("网站不可用时间不能为负数。", StatusCodes.Status400BadRequest);
        if (request.UnavailableMs is { } unavailableMs &&
            unavailableMs > (long)(finishedAtUtc - startedAtUtc).TotalMilliseconds)
            throw new DomainException("网站不可用时间不能超过发布耗时。", StatusCodes.Status400BadRequest);

        // AP-266：环境——显式传入优先；缺省时回落到项目级「默认 release 环境」（AP-264）。
        var environment = TextValue.OrNull(request.Environment);
        if (environment is { Length: > 64 })
            throw new DomainException("环境名称不能超过 64 个字符。", StatusCodes.Status400BadRequest);
        if (environment is null)
        {
            var fallback = await db.Projects.AsNoTracking()
                .Where(project => project.Name == projectName || project.Key == projectName)
                .Select(project => project.DefaultReleaseEnvironment)
                .FirstOrDefaultAsync(cancellationToken);
            environment = TextValue.OrNull(fallback);
        }

        // AP-266 / AP-319：关联的 release 工单编号（可空），统一大写并校验格式。
        var ticketKey = NormalizeTicketKey(request.ReleaseTicketKey);

        var entity = new ReleaseLog
        {
            ProjectName = projectName,
            ReleaseId = string.IsNullOrWhiteSpace(request.ReleaseId) ? null : request.ReleaseId.Trim(),
            PackageSizeBytes = request.PackageSizeBytes,
            StartedAtUtc = startedAtUtc,
            FinishedAtUtc = finishedAtUtc,
            UnavailableMs = request.UnavailableMs,
            Environment = environment,
            ReleaseTicketKey = ticketKey,
            ReportedByUserId = userId,
            CreatedAtUtc = DateTime.UtcNow
        };
        db.ReleaseLogs.Add(entity);
        await db.SaveChangesAsync(cancellationToken);
        return ToDto(entity);
    }
}
