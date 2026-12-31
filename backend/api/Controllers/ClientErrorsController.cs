using AgentPilot.Api.Contracts;
using AgentPilot.Api.Data;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;
using Microsoft.EntityFrameworkCore;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-306：前端错误上报与查询。上报匿名可用（登录失效时也要能报），查询需登录。</summary>
[ApiController]
[Route("api/client-errors")]
public sealed class ClientErrorsController(AppDbContext db) : ControllerBase
{
    public const int MaxBatchSize = 20;
    private static readonly TimeSpan Retention = TimeSpan.FromDays(30);

    [HttpPost]
    [AllowAnonymous]
    [RequestSizeLimit(256 * 1024)]
    public async Task<ActionResult<CreateClientErrorsResponse>> Create(
        CreateClientErrorsRequest request,
        CancellationToken cancellationToken)
    {
        var items = request?.Errors;
        if (items is null || items.Count == 0)
            return Ok(new CreateClientErrorsResponse(0));
        if (items.Count > MaxBatchSize)
            throw new DomainException($"一次最多上报 {MaxBatchSize} 条客户端错误。", StatusCodes.Status400BadRequest);

        var userId = User.GetUserId();
        var now = DateTime.UtcNow;
        var accepted = 0;
        foreach (var item in items)
        {
            var message = (item?.Message ?? string.Empty).Trim();
            if (message.Length == 0) continue;
            db.ClientErrorLogs.Add(new ClientErrorLog
            {
                Source = Truncate((item!.Source ?? "unknown").Trim().ToLowerInvariant(), 32) ?? "unknown",
                Message = Truncate(message, 500) ?? string.Empty,
                Stack = Truncate(item.Stack, 4000),
                Route = Truncate(item.Route, 300),
                CorrelationId = Truncate(item.CorrelationId, 64),
                StatusCode = item.StatusCode,
                UserAgent = Truncate(item.UserAgent ?? Request.Headers.UserAgent.ToString(), 500),
                UserId = userId,
                CreatedAtUtc = now,
            });
            accepted++;
        }
        if (accepted > 0)
        {
            await db.SaveChangesAsync(cancellationToken);
            // 轻量保留策略：顺手清理 30 天前的记录（失败不影响上报）。
            try
            {
                var cutoff = now - Retention;
                await db.ClientErrorLogs.Where(x => x.CreatedAtUtc < cutoff).ExecuteDeleteAsync(cancellationToken);
            }
            catch
            {
                // 清理失败忽略。
            }
        }
        return Ok(new CreateClientErrorsResponse(accepted));
    }

    [HttpGet]
    [Authorize]
    public async Task<ActionResult<IReadOnlyList<ClientErrorDto>>> Get(
        [FromQuery] int limit = 100,
        [FromQuery] string? search = null,
        CancellationToken cancellationToken = default)
    {
        var take = Math.Clamp(limit, 1, 500);
        var query = db.ClientErrorLogs.AsNoTracking().AsQueryable();
        if (!string.IsNullOrWhiteSpace(search))
        {
            var term = search.Trim();
            query = query.Where(x => x.Message.Contains(term) ||
                                     (x.Route != null && x.Route.Contains(term)) ||
                                     (x.CorrelationId != null && x.CorrelationId.Contains(term)));
        }
        var rows = await query
            .OrderByDescending(x => x.Id)
            .Take(take)
            .Select(x => new ClientErrorDto(
                x.Id, x.Source, x.Message, x.Stack, x.Route, x.CorrelationId, x.StatusCode, x.UserAgent, x.UserId, x.CreatedAtUtc))
            .ToListAsync(cancellationToken);
        return Ok(rows);
    }

    private static string? Truncate(string? value, int max)
    {
        if (string.IsNullOrEmpty(value)) return null;
        return value.Length <= max ? value : value[..max];
    }
}
