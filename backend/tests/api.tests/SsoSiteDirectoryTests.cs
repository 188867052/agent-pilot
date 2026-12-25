using System.Net;
using System.Text;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.Extensions.Caching.Memory;
using Microsoft.Extensions.Logging.Abstractions;
using Microsoft.Extensions.Options;

namespace AgentPilot.Api.Tests;

/// <summary>
/// AP-217：站点切换器的入口地址改为从 SSO 站点登记获取，
/// 代码里不再写死任何系统地址。这里覆盖清单构建与降级规则。
/// </summary>
public sealed class SsoSiteDirectoryTests
{
    private static SiteDirectoryOptions Catalog() => new();

    [Fact]
    public void Build_TakesIconAndDescriptionFromSso_AndDropsMissingHomeUrl()
    {
        var targets = new[]
        {
            new SsoTargetPayload("agent-pilot", "Agent Pilot", "http://ap.example/", "AP", "问题与项目管理"),
            new SsoTargetPayload("quant", "QuantFold", "http://ap.example:8080/", null, "量化数据工作台"),
            new SsoTargetPayload("ledger", "Ledger 收支账簿", "  ", "LG", "收支对账与账目管理"),
            new SsoTargetPayload("folio", null, "http://ap.example:8085", "fo"),
            new SsoTargetPayload("xy", "Tiny", "http://ap.example:9000", null)
        };

        var sites = SsoSiteDirectory.Build(targets, "agent-pilot", "http://sso.example:8083", Catalog());

        // AP-226：当前站点也保留在清单里，由前端取当前项的名称与说明；HomeUrl 为空的条目直接丢弃。
        var jira = Assert.Single(sites, item => item.ClientId == "agent-pilot");
        Assert.Equal("问题与项目管理", jira.Description);
        Assert.DoesNotContain(sites, item => item.ClientId == "ledger");

        var quant = Assert.Single(sites, item => item.ClientId == "quant");
        Assert.Equal("http://ap.example:8080", quant.Url);           // 尾部斜杠归一
        Assert.Equal("QU", quant.Mark);                              // 无 Icon 时按 clientId 前两位兜底
        Assert.Equal("量化数据工作台", quant.Description);             // 说明直接来自 SSO

        var folio = Assert.Single(sites, item => item.ClientId == "folio");
        Assert.Equal("FO", folio.Mark);                              // 图标大写归一
        Assert.Equal("folio", folio.Label);                          // 显示名缺失时退回 clientId
        Assert.Equal(string.Empty, folio.Description);               // SSO 未给说明时不伪造

        Assert.Equal("XY", Assert.Single(sites, item => item.ClientId == "xy").Mark);
    }

    [Fact]
    public void Build_AppendsSsoEntryFromConfiguredServerUrl_UsingSsoSiteMetadata()
    {
        var targets = new[] { new SsoTargetPayload("quant", "QuantFold", "http://ap.example:8080", "QF", "量化数据工作台") };
        var meta = new SsoSiteMetaPayload("sso", "统一认证门户", "单点登录与权限管理", "so");

        var sites = SsoSiteDirectory.Build(targets, "agent-pilot", "http://sso.example:8083/", Catalog(), meta);

        var sso = Assert.Single(sites, item => item.ClientId == SsoSiteDirectory.SsoClientId);
        // 端口要保住：8083 这类非默认端口被丢掉就会点到别的系统。
        Assert.Equal("http://sso.example:8083", sso.Url);
        Assert.Equal("SO", sso.Mark);
        Assert.Equal("统一认证门户", sso.Label);
        Assert.Equal("单点登录与权限管理", sso.Description);
    }

    [Fact]
    public void Build_KeepsSsoTargetFromSso_WhenRegistered()
    {
        var targets = new[]
        {
            new SsoTargetPayload("quant", "QuantFold", "http://ap.example:8080", "QF"),
            new SsoTargetPayload("sso", "统一认证门户", "http://portal.example", "SS", "来自 SSO 的说明")
        };

        var sites = SsoSiteDirectory.Build(targets, "agent-pilot", "http://sso.example:8083", Catalog());

        var sso = Assert.Single(sites, item => item.ClientId == SsoSiteDirectory.SsoClientId);
        Assert.Equal("http://portal.example", sso.Url);
        Assert.Equal("统一认证门户", sso.Label);
        Assert.Equal("来自 SSO 的说明", sso.Description);
    }

    [Fact]
    public void Build_EmptyTargets_ReturnsEmpty()
    {
        Assert.Empty(SsoSiteDirectory.Build(null, "agent-pilot", "http://sso.example:8083", Catalog()));
        Assert.Empty(SsoSiteDirectory.Build([], "agent-pilot", "http://sso.example:8083", Catalog()));
    }

    [Fact]
    public async Task GetSitesAsync_CachesSuccess_AndDoesNotHitSsoTwice()
    {
        using var cache = new MemoryCache(new MemoryCacheOptions { SizeLimit = 100 });
        var handler = new CountingHandler("""{"targets":[{"clientId":"quant","displayName":"QuantFold","homeUrl":"http://q.example:8080","icon":"QF","description":"量化数据工作台"}],"site":{"clientId":"sso","displayName":"统一身份认证","description":"SSO 登录与管理","icon":"SSO"}}""");
        var directory = new SsoSiteDirectory(
            new HttpClient(handler), cache, NullLogger<SsoSiteDirectory>.Instance,
            Options.Create(new SsoOptions { Enabled = true, ServerUrl = "http://sso.example:8083", ClientId = "agent-pilot" }),
            Options.Create(new SiteDirectoryOptions { CacheSeconds = 60 }));

        var first = await directory.GetSitesAsync(CancellationToken.None);
        var second = await directory.GetSitesAsync(CancellationToken.None);

        Assert.Equal(1, handler.Calls);
        Assert.Equal(first.Count, second.Count);
        var quant = Assert.Single(first, item => item.ClientId == "quant");
        Assert.Equal("http://q.example:8080", quant.Url);
        Assert.Equal("QF", quant.Mark);
        Assert.Equal("量化数据工作台", quant.Description);
        // 统一身份认证入口按本站配置的地址追加，展示元数据取自 SSO 的 site 字段。
        var sso = Assert.Single(first, item => item.ClientId == SsoSiteDirectory.SsoClientId);
        Assert.Equal("http://sso.example:8083", sso.Url);
        Assert.Equal("SSO 登录与管理", sso.Description);
        Assert.Equal("SSO", sso.Mark);
    }

    [Fact]
    public async Task GetSitesAsync_SsoUnreachable_ReturnsEmptyWithoutThrowing()
    {
        using var cache = new MemoryCache(new MemoryCacheOptions { SizeLimit = 100 });
        var handler = new CountingHandler("", HttpStatusCode.BadGateway);
        var directory = new SsoSiteDirectory(
            new HttpClient(handler), cache, NullLogger<SsoSiteDirectory>.Instance,
            Options.Create(new SsoOptions { Enabled = true, ServerUrl = "http://sso.example:8083", ClientId = "agent-pilot" }),
            Options.Create(new SiteDirectoryOptions { CacheSeconds = 60 }));

        Assert.Empty(await directory.GetSitesAsync(CancellationToken.None));
    }

    [Fact]
    public async Task GetSitesAsync_SsoDisabled_SkipsRequest()
    {
        using var cache = new MemoryCache(new MemoryCacheOptions { SizeLimit = 100 });
        var handler = new CountingHandler("""{"targets":[]}""");
        var directory = new SsoSiteDirectory(
            new HttpClient(handler), cache, NullLogger<SsoSiteDirectory>.Instance,
            Options.Create(new SsoOptions { Enabled = false, ServerUrl = "http://sso.example:8083", ClientId = "agent-pilot" }),
            Options.Create(new SiteDirectoryOptions { CacheSeconds = 60 }));

        Assert.Empty(await directory.GetSitesAsync(CancellationToken.None));
        Assert.Equal(0, handler.Calls);
    }

    private sealed class CountingHandler(string body, HttpStatusCode status = HttpStatusCode.OK) : HttpMessageHandler
    {
        public int Calls;

        protected override Task<HttpResponseMessage> SendAsync(HttpRequestMessage request, CancellationToken cancellationToken)
        {
            Calls++;
            return Task.FromResult(new HttpResponseMessage(status)
            {
                Content = new StringContent(body, Encoding.UTF8, "application/json")
            });
        }
    }
}
