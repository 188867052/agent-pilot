using System.Net.Http.Json;
using System.Text.Json;
using System.Text.Json.Serialization;
using AgentPilot.Api.Infrastructure;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Services;

/// <summary>
/// 站点入口清单：左上角站点切换器展示的其它系统地址。
///
/// AP-217 之前这些地址写死在前端 sites.ts 里，线上改端口/域名就得改前端代码重新发版，
/// 而且一旦忘记同步就会出现「点进去是 404 或错误端口」。
/// AP-226 起各系统的 HomeUrl / DisplayName / Icon / Description 全部来自 SSO
/// <c>/api/sso/config</c>，本站只做缓存与归一化；SSO 不可达时返回空清单，由前端回退到本地兜底项。
/// </summary>
public sealed class SsoSiteDirectory(
    HttpClient http,
    IMemoryCache cache,
    ILogger<SsoSiteDirectory> logger,
    IOptions<SsoOptions>? ssoOptions = null,
    IOptions<SiteDirectoryOptions>? directoryOptions = null)
{
    private const string CacheKey = "ap:sso-site-directory";

    /// <summary>SSO 自己在切换器里的条目 id（SSO 不会把自身登记进 targets，需要本站补一条）。</summary>
    public const string SsoClientId = "sso";

    /// <summary>SSO 恢复可用后的重试间隔：失败结果也缓存，避免每次渲染都打爆 SSO。</summary>
    private static readonly TimeSpan FailureTtl = TimeSpan.FromSeconds(15);

    private SsoOptions Sso { get; } = ssoOptions?.Value ?? new SsoOptions();
    private SiteDirectoryOptions Catalog { get; } = directoryOptions?.Value ?? new SiteDirectoryOptions();

    /// <summary>取站点清单（不含当前站点）。异常已吞掉，调用方拿到空清单即可降级渲染。</summary>
    public async Task<IReadOnlyList<SsoSiteDto>> GetSitesAsync(CancellationToken cancellationToken)
    {
        if (!Sso.Enabled)
            return [];

        if (cache.TryGetValue(CacheKey, out IReadOnlyList<SsoSiteDto>? cached) && cached is not null)
            return cached;

        IReadOnlyList<SsoSiteDto> sites;
        TimeSpan ttl;
        try
        {
            sites = await FetchAsync(cancellationToken);
            ttl = Catalog.CacheSeconds > 0 ? TimeSpan.FromSeconds(Catalog.CacheSeconds) : TimeSpan.Zero;
        }
        catch (Exception ex) when (ex is not OperationCanceledException)
        {
            logger.LogWarning(ex, "SSO 站点清单获取失败，本次返回空清单由前端回退。");
            sites = [];
            ttl = FailureTtl;
        }

        if (ttl > TimeSpan.Zero)
            cache.Set(CacheKey, sites, new MemoryCacheEntryOptions { Size = 1, AbsoluteExpirationRelativeToNow = ttl });
        return sites;
    }

    private async Task<IReadOnlyList<SsoSiteDto>> FetchAsync(CancellationToken cancellationToken)
    {
        var url = $"{Sso.ServerUrl.TrimEnd('/')}/api/sso/config";
        using var response = await http.GetAsync(url, cancellationToken);
        if (!response.IsSuccessStatusCode)
        {
            logger.LogWarning("SSO 站点清单返回非成功状态 {Status}", (int)response.StatusCode);
            return [];
        }

        var payload = await response.Content
            .ReadFromJsonAsync<SsoConfigPayload>(JsonOptions, cancellationToken);
        return Build(payload?.Targets, Sso.ClientId, Sso.ServerUrl, Catalog, payload?.Site);
    }

    /// <summary>
    /// 把 SSO targets 转成展示项：HomeUrl 为空的条目丢弃，图标与说明直接采用 SSO 下发的值。
    /// 当前站点也保留在清单里，前端从中取当前项的名称与说明，从而整份列表都由 SSO 驱动。
    /// SSO 自身的入口按本站配置的 ServerUrl 拼地址，展示名/说明/图标取 SSO 的 site 元数据。
    /// </summary>
    public static IReadOnlyList<SsoSiteDto> Build(
        IReadOnlyList<SsoTargetPayload>? targets, string selfClientId, string ssoServerUrl,
        SiteDirectoryOptions catalog, SsoSiteMetaPayload? siteMeta = null)
    {
        if (targets is null || targets.Count == 0)
            return [];

        var results = new List<SsoSiteDto>(targets.Count + 1);
        foreach (var target in targets)
        {
            if (string.IsNullOrWhiteSpace(target.HomeUrl))
                continue;

            var mark = FirstNonEmpty(target.Icon, DeriveMark(target.ClientId));
            if (string.IsNullOrEmpty(mark))
                continue;

            results.Add(new SsoSiteDto(
                target.ClientId,
                FirstNonEmpty(target.DisplayName, target.ClientId),
                target.Description?.Trim() ?? string.Empty,
                target.HomeUrl.TrimEnd('/'),
                mark.ToUpperInvariant()));
        }

        if (!string.IsNullOrWhiteSpace(ssoServerUrl)
            && Uri.TryCreate(ssoServerUrl.TrimEnd('/'), UriKind.Absolute, out var ssoUri)
            && !results.Any(item => string.Equals(item.ClientId, SsoClientId, StringComparison.OrdinalIgnoreCase)))
        {
            var ssoMark = FirstNonEmpty(siteMeta?.Icon, "SSO").ToUpperInvariant();
            results.Add(new SsoSiteDto(
                SsoClientId,
                FirstNonEmpty(siteMeta?.DisplayName, "统一身份认证"),
                FirstNonEmpty(siteMeta?.Description, "SSO 登录与管理"),
                $"{ssoUri.Scheme}://{ssoUri.Authority}",
                ssoMark));
        }

        return results;
    }

    /// <summary>图标兜底：没有配置 Icon 时取 clientId 前两位，保证列表不会出现空白方块。</summary>
    private static string DeriveMark(string clientId)
        => string.IsNullOrEmpty(clientId) ? string.Empty : clientId.Length <= 2 ? clientId : clientId[..2];

    private static string FirstNonEmpty(params string?[] values)
    {
        foreach (var value in values)
            if (!string.IsNullOrWhiteSpace(value))
                return value.Trim();
        return string.Empty;
    }

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNameCaseInsensitive = true
    };
}

/// <summary>站点展示项。<see cref="Url"/> 一律来自 SSO，代码里不再保存任何系统地址。</summary>
public sealed record SsoSiteDto(
    string ClientId,
    string Label,
    string Description,
    string Url,
    string Mark);

/// <summary>SSO <c>/api/sso/config</c> 的响应结构（只声明需要的字段）。</summary>
public sealed record SsoConfigPayload(
    [property: JsonPropertyName("targets")] IReadOnlyList<SsoTargetPayload>? Targets,
    [property: JsonPropertyName("site")] SsoSiteMetaPayload? Site);

public sealed record SsoTargetPayload(
    [property: JsonPropertyName("clientId")] string ClientId,
    [property: JsonPropertyName("displayName")] string? DisplayName,
    [property: JsonPropertyName("homeUrl")] string? HomeUrl,
    [property: JsonPropertyName("icon")] string? Icon,
    [property: JsonPropertyName("description")] string? Description = null);

/// <summary>SSO 自身在切换器里的展示元数据（AP-226 起由 SSO /api/sso/config 的 site 字段下发）。</summary>
public sealed record SsoSiteMetaPayload(
    [property: JsonPropertyName("clientId")] string? ClientId,
    [property: JsonPropertyName("displayName")] string? DisplayName,
    [property: JsonPropertyName("description")] string? Description,
    [property: JsonPropertyName("icon")] string? Icon);

/// <summary>站点清单缓存配置（AP-226 起展示字段全部来自 SSO，本配置只保留缓存时长）。</summary>
public sealed class SiteDirectoryOptions
{
    public const string SectionName = "SiteDirectory";

    /// <summary>站点清单缓存秒数，改 SSO 配置后最多等这么久生效。</summary>
    public int CacheSeconds { get; set; } = 60;
}
