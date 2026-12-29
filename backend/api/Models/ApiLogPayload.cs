namespace AgentPilot.Api.Models;

/// <summary>
/// AP-296：MCP 请求/响应正文从 ApiLogs 主表拆出单独存放，避免主表行过宽导致页分裂与全表扫描；
/// 一条 ApiLog 最多对应一条 payload（主键即 ApiLogId），主表只保留统计与检索字段。
/// </summary>
public sealed class ApiLogPayload
{
    public long ApiLogId { get; set; }
    public string? RequestBody { get; set; }
    public string? ResponseBody { get; set; }
}
