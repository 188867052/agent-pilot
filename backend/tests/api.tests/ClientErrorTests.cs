using System.Reflection;
using AgentPilot.Api.Contracts;
using AgentPilot.Api.Controllers;
using AgentPilot.Api.Infrastructure;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Http;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Tests;

/// <summary>AP-306：前端客户端错误上报接口（批量上报、截断、鉴权）。</summary>
public sealed class ClientErrorTests
{
    private static ClientErrorsController CreateController(AgentPilot.Api.Data.AppDbContext context, string? userAgent = "test-agent")
    {
        var http = new DefaultHttpContext();
        if (userAgent is not null) http.Request.Headers["User-Agent"] = userAgent;
        return new ClientErrorsController(context)
        {
            ControllerContext = new ControllerContext { HttpContext = http },
        };
    }

    [Fact]
    public async Task Create_SavesValidItems_TruncatesLongText_AndQueryReturnsThem()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var controller = CreateController(context);

        var longMessage = new string('x', 700);
        var result = await controller.Create(new CreateClientErrorsRequest(new[]
        {
            new ClientErrorItemRequest("Window.Error", longMessage, "stack..." + new string('s', 4100), "/issues?x=1", "corr-1", 500, null),
            new ClientErrorItemRequest("API", "   ", null), // 空消息被忽略
            new ClientErrorItemRequest("unhandledrejection", "boom", null, null, null, null, "custom-ua"),
        }), CancellationToken.None);

        var ok = Assert.IsType<OkObjectResult>(result.Result);
        var payload = Assert.IsType<CreateClientErrorsResponse>(ok.Value);
        Assert.Equal(2, payload.Accepted);

        var listResult = await controller.Get(50, null, CancellationToken.None);
        var listOk = Assert.IsType<OkObjectResult>(listResult.Result);
        var rows = Assert.IsAssignableFrom<IReadOnlyList<ClientErrorDto>>(listOk.Value);
        Assert.Equal(2, rows.Count);

        var first = rows.Single(x => x.Source == "window.error");
        Assert.Equal(500, first.Message.Length);
        Assert.Equal(4000, first.Stack!.Length);
        Assert.Equal("/issues?x=1", first.Route);
        Assert.Equal("corr-1", first.CorrelationId);
        Assert.Equal(500, first.StatusCode);
        Assert.Equal("test-agent", first.UserAgent);

        var second = rows.Single(x => x.Source == "unhandledrejection");
        Assert.Equal("custom-ua", second.UserAgent);

        var filtered = await controller.Get(10, "corr-1", CancellationToken.None);
        var filteredRows = Assert.IsAssignableFrom<IReadOnlyList<ClientErrorDto>>(Assert.IsType<OkObjectResult>(filtered.Result).Value);
        Assert.Single(filteredRows);
    }

    [Fact]
    public async Task Create_RejectsTooLargeBatch()
    {
        await using var database = await TestDatabase.CreateAsync();
        await using var context = database.CreateContext();
        var controller = CreateController(context);
        var many = Enumerable.Range(0, 21)
            .Select(i => new ClientErrorItemRequest("window.error", $"err {i}"))
            .ToList();
        var ex = await Assert.ThrowsAsync<DomainException>(() =>
            controller.Create(new CreateClientErrorsRequest(many), CancellationToken.None));
        Assert.Equal(StatusCodes.Status400BadRequest, ex.StatusCode);
    }

    [Fact]
    public void EndpointAttributes_ReportAnonymous_QueryAuthorized()
    {
        var create = typeof(ClientErrorsController).GetMethod(nameof(ClientErrorsController.Create))!;
        var get = typeof(ClientErrorsController).GetMethod(nameof(ClientErrorsController.Get))!;
        Assert.NotNull(create.GetCustomAttribute<AllowAnonymousAttribute>());
        Assert.NotNull(get.GetCustomAttribute<AuthorizeAttribute>());
    }
}
