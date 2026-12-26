using System.Text;
using System.Text.Json;
using AgentPilot.Api.Infrastructure;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;
using Microsoft.AspNetCore.Mvc.Abstractions;
using Microsoft.AspNetCore.Mvc.Filters;
using Microsoft.AspNetCore.Routing;
using Microsoft.Extensions.DependencyInjection;

namespace AgentPilot.Api.Tests;

/// <summary>AP-167：GET JSON 接口条件请求（ETag / If-None-Match → 304）。</summary>
public sealed class ConditionalGetFilterTests
{
    private sealed record SampleDto(int Id, string Name);

    private static ActionExecutingContext CreateContext(string method, string? ifNoneMatch = null)
    {
        var services = new ServiceCollection().AddLogging().BuildServiceProvider();
        var http = new DefaultHttpContext { RequestServices = services };
        http.Response.Body = new MemoryStream();
        http.Request.Method = method;
        if (ifNoneMatch is not null) http.Request.Headers.IfNoneMatch = ifNoneMatch;
        var actionContext = new ActionContext(http, new RouteData(), new ActionDescriptor());
        return new ActionExecutingContext(
            actionContext,
            [],
            new Dictionary<string, object?>(),
            controller: new object());
    }

    private static ResultExecutingContext Execute(ActionExecutingContext context, IActionResult result)
        => new(context, [], result, controller: new object());

    private static async Task<string> ReadBodyAsync(ActionContext context)
    {
        context.HttpContext.Response.Body.Position = 0;
        using var reader = new StreamReader(context.HttpContext.Response.Body, Encoding.UTF8);
        return await reader.ReadToEndAsync();
    }

    private static async Task<(ActionContext Context, string Body)> RunAsync(string method, string? ifNoneMatch, IActionResult result)
    {
        var executing = CreateContext(method, ifNoneMatch);
        var resultContext = Execute(executing, result);
        new ConditionalGetFilter().OnResultExecuting(resultContext);
        var actionContext = resultContext;
        await resultContext.Result!.ExecuteResultAsync(actionContext);
        return (actionContext, await ReadBodyAsync(actionContext));
    }

    [Fact]
    public async Task GetJson_AddsWeakETagAndRevalidatingCacheHeaders()
    {
        var (context, body) = await RunAsync("GET", null, new OkObjectResult(new SampleDto(7, "Agent")));

        var response = context.HttpContext.Response;
        var etag = response.Headers.ETag.ToString();
        Assert.StartsWith("W/\"", etag);
        Assert.EndsWith("\"", etag);
        Assert.Equal(32, etag.Length - 4);
        Assert.Equal("private, no-cache", response.Headers.CacheControl.ToString());
        Assert.Contains("Accept-Encoding", response.Headers.Vary.ToString());
        Assert.Equal(StatusCodes.Status200OK, response.StatusCode);
        Assert.Equal("application/json; charset=utf-8", response.ContentType);
        Assert.Equal("{\"id\":7,\"name\":\"Agent\"}", body);
    }

    [Fact]
    public async Task GetJson_WithMatchingIfNoneMatch_Returns304WithoutBody()
    {
        var (first, _) = await RunAsync("GET", null, new OkObjectResult(new SampleDto(7, "Agent")));
        var etag = first.HttpContext.Response.Headers.ETag.ToString();

        var (second, body) = await RunAsync("GET", etag, new OkObjectResult(new SampleDto(7, "Agent")));

        Assert.Equal(StatusCodes.Status304NotModified, second.HttpContext.Response.StatusCode);
        Assert.Equal(string.Empty, body);
        Assert.Equal(etag, second.HttpContext.Response.Headers.ETag.ToString());
    }

    [Fact]
    public async Task GetJson_WithStaleOrListedIfNoneMatch_OnlyMatchingTagReturns304()
    {
        var (first, _) = await RunAsync("GET", null, new OkObjectResult(new SampleDto(1, "A")));
        var etag = first.HttpContext.Response.Headers.ETag.ToString();

        var (stale, staleBody) = await RunAsync("GET", "W/\"00000000000000000000000000000000\"", new OkObjectResult(new SampleDto(1, "A")));
        Assert.Equal(StatusCodes.Status200OK, stale.HttpContext.Response.StatusCode);
        Assert.NotEqual(string.Empty, staleBody);

        var (listed, listedBody) = await RunAsync("GET", "W/\"other\", " + etag, new OkObjectResult(new SampleDto(1, "A")));
        Assert.Equal(StatusCodes.Status304NotModified, listed.HttpContext.Response.StatusCode);
        Assert.Equal(string.Empty, listedBody);

        var (wildcard, _) = await RunAsync("GET", "*", new OkObjectResult(new SampleDto(1, "A")));
        Assert.Equal(StatusCodes.Status304NotModified, wildcard.HttpContext.Response.StatusCode);
    }

    [Fact]
    public async Task GetJson_ChangedBody_ProducesDifferentETag()
    {
        var (a, _) = await RunAsync("GET", null, new OkObjectResult(new SampleDto(1, "A")));
        var etagA = a.HttpContext.Response.Headers.ETag.ToString();

        var (b, _) = await RunAsync("GET", etagA, new OkObjectResult(new SampleDto(1, "B")));

        Assert.Equal(StatusCodes.Status200OK, b.HttpContext.Response.StatusCode);
        Assert.NotEqual(etagA, b.HttpContext.Response.Headers.ETag.ToString());
    }

    [Fact]
    public async Task NonGetOrNon200_IsLeftUntouched()
    {
        var post = new OkObjectResult(new SampleDto(1, "A"));
        var executing = CreateContext("POST");
        var postContext = Execute(executing, post);
        new ConditionalGetFilter().OnResultExecuting(postContext);
        Assert.Same(post, postContext.Result);
        Assert.False(postContext.HttpContext.Response.Headers.ContainsKey("ETag"));

        var created = new ObjectResult(new SampleDto(1, "A")) { StatusCode = StatusCodes.Status201Created };
        var createdExecuting = CreateContext("GET");
        var createdContext = Execute(createdExecuting, created);
        new ConditionalGetFilter().OnResultExecuting(createdContext);
        Assert.Same(created, createdContext.Result);
        Assert.False(createdContext.HttpContext.Response.Headers.ContainsKey("ETag"));

        var noContent = new NoContentResult();
        var ncContext = Execute(CreateContext("GET"), noContent);
        new ConditionalGetFilter().OnResultExecuting(ncContext);
        Assert.Same(noContent, ncContext.Result);
    }

    [Fact]
    public void IsNotModified_UsesWeakComparison()
    {
        var etag = ConditionalGetFilter.ComputeETag(Encoding.UTF8.GetBytes("{\"a\":1}"));

        Assert.True(ConditionalGetFilter.IsNotModified(etag, etag));
        Assert.True(ConditionalGetFilter.IsNotModified(etag[2..], etag));
        Assert.True(ConditionalGetFilter.IsNotModified("\"x\", " + etag + " , W/\"y\"", etag));
        Assert.False(ConditionalGetFilter.IsNotModified("\"x\"", etag));
        Assert.False(ConditionalGetFilter.IsNotModified(null, etag));
    }
}
