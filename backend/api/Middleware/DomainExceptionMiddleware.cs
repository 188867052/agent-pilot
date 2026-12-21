using JiraLite.Api.Infrastructure;

namespace JiraLite.Api.Middleware;

/// <summary>把业务异常（DomainException）转成统一格式的 JSON 错误响应。</summary>
public sealed class DomainExceptionMiddleware(RequestDelegate next, ILogger<DomainExceptionMiddleware> logger)
{
    public async Task InvokeAsync(HttpContext context)
    {
        try
        {
            await next(context);
        }
        catch (DomainException exception)
        {
            if (context.Response.HasStarted)
                throw;

            logger.LogWarning("业务规则拒绝请求 {Path}: {Message}", context.Request.Path, exception.Message);
            context.Response.Clear();
            context.Response.StatusCode = exception.StatusCode;
            await context.Response.WriteAsJsonAsync(new { message = exception.Message });
        }
    }
}

public static class DomainExceptionMiddlewareExtensions
{
    public static IApplicationBuilder UseDomainExceptions(this IApplicationBuilder app)
        => app.UseMiddleware<DomainExceptionMiddleware>();
}
