namespace AgentPilot.Api.Infrastructure;

/// <summary>
/// 业务规则被违反时抛出，由 DomainExceptionMiddleware 转成统一 JSON 错误响应。
/// </summary>
public sealed class DomainException(string message, int statusCode = StatusCodes.Status400BadRequest) : Exception(message)
{
    public int StatusCode { get; } = statusCode;
}
