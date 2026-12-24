using AgentPilot.Api.Contracts;
using AgentPilot.Api.Services;
using Microsoft.AspNetCore.Authorization;
using Microsoft.AspNetCore.Mvc;

namespace AgentPilot.Api.Controllers;

/// <summary>AP-176：系统变量表（单表 key/value）读写接口，供系统设置页等读取/保存全局变量。</summary>
[ApiController]
[Authorize]
[Route("api/system-variables")]
public sealed class SystemVariablesController(SystemVariableService variables) : ControllerBase
{
    [HttpGet]
    public async Task<ActionResult<IReadOnlyList<SystemVariableDto>>> GetAll(CancellationToken cancellationToken)
        => Ok(await variables.GetAllAsync(cancellationToken));

    [HttpPut("{key}")]
    public async Task<ActionResult<SystemVariableDto>> Set(
        string key,
        UpdateSystemVariableRequest request,
        CancellationToken cancellationToken)
        => Ok(await variables.SetAsync(key, request.Value, cancellationToken));
}
