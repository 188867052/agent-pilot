using System.Text;
using System.Text.Json;
using System.Text.Json.Nodes;
using AgentPilot.Api.Infrastructure;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>
/// AP-158: Agent Pilot MCP 服务端点（Streamable HTTP，JSON-RPC 2.0）。
/// 客户端以 <c>POST /api/mcp</c> 发送单条或批量 JSON-RPC 消息，使用与 REST API 相同的
/// <c>Authorization: Bearer &lt;JWT&gt;</c> 认证；工具执行身份即 token 所属用户。
/// </summary>
[Authorize]
[Route("api/mcp")]
public sealed class McpController(McpService mcp) : ControllerBase
{
    private const string JsonContentType = "application/json; charset=utf-8";

    [HttpPost]
    [RequestSizeLimit(1024 * 1024)]
    public async Task<IActionResult> Post(CancellationToken cancellationToken)
    {
        var userId = User.RequireUserId();

        string raw;
        using (var reader = new StreamReader(Request.Body, Encoding.UTF8))
            raw = await reader.ReadToEndAsync(cancellationToken);

        if (string.IsNullOrWhiteSpace(raw))
            return JsonText(McpService.ErrorResponse(null, -32700, "Parse error：请求体为空。"));

        JsonDocument document;
        try
        {
            document = JsonDocument.Parse(raw);
        }
        catch (JsonException)
        {
            return JsonText(McpService.ErrorResponse(null, -32700, "Parse error：请求体不是有效的 JSON。"));
        }

        using (document)
        {
            var root = document.RootElement;

            if (root.ValueKind == JsonValueKind.Array)
            {
                var responses = new JsonArray();
                foreach (var item in root.EnumerateArray())
                {
                    var response = await mcp.HandleAsync(item.Clone(), userId, cancellationToken);
                    if (response is not null)
                        responses.Add(response);
                }
                // 批量请求里全是通知时按规范返回 202，无响应体。
                return responses.Count == 0
                    ? StatusCode(StatusCodes.Status202Accepted)
                    : JsonText(responses.ToJsonString(McpService.JsonOptions));
            }

            if (root.ValueKind != JsonValueKind.Object)
                return JsonText(McpService.ErrorResponse(null, -32600, "Invalid Request：JSON-RPC 消息必须是对象或数组。"));

            var single = await mcp.HandleAsync(root.Clone(), userId, cancellationToken);
            // 通知（如 notifications/initialized）不需要响应体。
            return single is null
                ? StatusCode(StatusCodes.Status202Accepted)
                : JsonText(single.ToJsonString(McpService.JsonOptions));
        }
    }

    /// <summary>本服务不提供独立的 SSE 推送流，按 Streamable HTTP 规范返回 405。</summary>
    [HttpGet]
    public IActionResult Get() => StatusCode(StatusCodes.Status405MethodNotAllowed);

    /// <summary>本服务不维护 MCP 会话，按 Streamable HTTP 规范返回 405。</summary>
    [HttpDelete]
    public IActionResult Delete() => StatusCode(StatusCodes.Status405MethodNotAllowed);

    private ContentResult JsonText(string json)
        => new() { Content = json, ContentType = JsonContentType, StatusCode = StatusCodes.Status200OK };

    private ContentResult JsonText(JsonNode node)
        => JsonText(node.ToJsonString(McpService.JsonOptions));
}
