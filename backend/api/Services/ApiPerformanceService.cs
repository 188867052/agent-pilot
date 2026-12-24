using JiraLite.Api.Contracts;
using JiraLite.Api.Data;
using Microsoft.EntityFrameworkCore;

namespace JiraLite.Api.Services;

public sealed class ApiPerformanceService(AppDbContext db)
{
    private const int MaxSample = 200_000;
    private const long SlowThresholdMs = 1000;

    public async Task<ApiPerformanceResponse> GetAsync(
        string? range,
        string? search,
        string? sortBy,
        int page,
        int pageSize,
        CancellationToken cancellationToken)
    {
        var now = DateTimeOffset.UtcNow;
        var normalizedRange = (range ?? string.Empty).Trim().ToLowerInvariant();
        var from = normalizedRange switch
        {
            "1h" => now.AddHours(-1),
            "7d" => now.AddDays(-7),
            "30d" => now.AddDays(-30),
            _ => now.AddHours(-24)
        };

        var query = db.ApiLogs.AsNoTracking()
            .Where(log => log.RequestedAtUnixMs >= from.ToUnixTimeMilliseconds());
        var term = (search ?? string.Empty).Trim();
        if (term.Length > 0)
            query = query.Where(log => log.Path.Contains(term) ||
                (log.RouteTemplate != null && log.RouteTemplate.Contains(term)));

        var slowRequests = await query
            .OrderByDescending(log => log.DurationMs)
            .ThenByDescending(log => log.Id)
            .Take(10)
            .Select(log => new ApiPerformanceSlowRequest(
                log.RequestedAtUtc,
                log.Method,
                log.RouteTemplate ?? log.Path,
                log.QueryString,
                log.DurationMs,
                log.StatusCode))
            .ToListAsync(cancellationToken);

        var rows = await query
            .OrderByDescending(log => log.RequestedAtUnixMs)
            .Take(MaxSample)
            .Select(log => new PerformanceLogRow(
                log.Method,
                log.RouteTemplate ?? log.Path,
                log.DurationMs,
                log.Succeeded,
                log.RequestedAtUtc))
            .ToListAsync(cancellationToken);

        var allDurations = rows.Select(row => row.DurationMs).OrderBy(value => value).ToList();
        var summary = new ApiPerformanceSummary(
            rows.Count,
            rows.Count(row => !row.Succeeded),
            allDurations.Count == 0 ? 0 : Math.Round(allDurations.Average(), 1),
            Percentile(allDurations, 0.50),
            Percentile(allDurations, 0.95),
            Percentile(allDurations, 0.99),
            allDurations.Count == 0 ? 0 : allDurations[^1],
            allDurations.Count(value => value >= SlowThresholdMs));

        var endpoints = rows
            .GroupBy(row => new { row.Method, row.Path })
            .Select(group =>
            {
                var durations = group.Select(row => row.DurationMs).OrderBy(value => value).ToList();
                return new ApiPerformanceEndpoint(
                    group.Key.Method,
                    group.Key.Path,
                    group.Count(),
                    group.Count(row => !row.Succeeded),
                    Math.Round(durations.Average(), 1),
                    Percentile(durations, 0.50),
                    Percentile(durations, 0.95),
                    Percentile(durations, 0.99),
                    durations[^1],
                    group.Max(row => row.RequestedAtUtc));
            })
            .ToList();

        var ordered = (sortBy ?? string.Empty).Trim().ToLowerInvariant() switch
        {
            "avg" => endpoints.OrderByDescending(item => item.AverageMs).ThenByDescending(item => item.P95Ms),
            "max" => endpoints.OrderByDescending(item => item.MaxMs).ThenByDescending(item => item.P95Ms),
            "p50" => endpoints.OrderByDescending(item => item.P50Ms).ThenByDescending(item => item.P95Ms),
            "count" => endpoints.OrderByDescending(item => item.Calls).ThenByDescending(item => item.P95Ms),
            _ => endpoints.OrderByDescending(item => item.P95Ms).ThenByDescending(item => item.Calls)
        };
        var allEndpoints = ordered.ThenBy(item => item.Method).ThenBy(item => item.Path).ToArray();

        page = Math.Max(1, page);
        pageSize = Math.Clamp(pageSize, 1, 100);
        var total = allEndpoints.Length;
        var totalPages = Math.Max(1, (int)Math.Ceiling(total / (double)pageSize));
        page = Math.Min(page, totalPages);
        var pagedEndpoints = allEndpoints.Skip((page - 1) * pageSize).Take(pageSize).ToArray();

        return new ApiPerformanceResponse(
            summary,
            pagedEndpoints,
            slowRequests,
            rows.Count >= MaxSample,
            total,
            page,
            pageSize,
            totalPages);
    }

    private static long Percentile(IReadOnlyList<long> sorted, double fraction)
    {
        if (sorted.Count == 0) return 0;
        var index = (int)Math.Ceiling(fraction * sorted.Count) - 1;
        return sorted[Math.Clamp(index, 0, sorted.Count - 1)];
    }

    private sealed record PerformanceLogRow(
        string Method,
        string Path,
        long DurationMs,
        bool Succeeded,
        DateTimeOffset RequestedAtUtc);
}
