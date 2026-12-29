using AgentPilot.Api.Contracts;
using AgentPilot.Api.Models;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>
/// AP-303：统一状态字典只读接口。看板列类别、默认列名、默认中文名与兼容别名只由
/// <see cref="StatusDictionary"/> 维护，前端 / 外部集成读取此接口即可与后端、MCP、自动回退保持一致。
/// </summary>
[ApiController]
[Authorize]
[Route("api/status-dictionary")]
public sealed class StatusDictionaryController : ControllerBase
{
    [HttpGet]
    public ActionResult<IReadOnlyList<StatusDictionaryItemDto>> GetAll()
        => Ok(StatusDictionary.All
            .Select(item => new StatusDictionaryItemDto(
                item.Category.ToString(),
                item.ColumnName,
                item.Label,
                item.IsDone,
                item.Aliases))
            .ToList());
}
