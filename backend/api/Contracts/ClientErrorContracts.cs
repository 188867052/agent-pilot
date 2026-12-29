namespace AgentPilot.Api.Contracts;

/// <summary>AP-306：前端上报的单条客户端错误。</summary>
public sealed record ClientErrorItemRequest(
    string? Source,
    string? Message,
    string? Stack = null,
    string? Route = null,
    string? CorrelationId = null,
    int? StatusCode = null,
    string? UserAgent = null);

/// <summary>AP-306：批量上报（一次最多 20 条，避免刷接口）。</summary>
public sealed record CreateClientErrorsRequest(
    IReadOnlyList<ClientErrorItemRequest>? Errors);

/// <summary>AP-306：客户端错误记录（服务端查询返回）。</summary>
public sealed record ClientErrorDto(
    long Id,
    string Source,
    string Message,
    string? Stack,
    string? Route,
    string? CorrelationId,
    int? StatusCode,
    string? UserAgent,
    int? UserId,
    DateTime CreatedAtUtc);

/// <summary>AP-306：批量上报结果。</summary>
public sealed record CreateClientErrorsResponse(int Accepted);
