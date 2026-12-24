namespace AgentPilot.Api.Contracts;

/// <summary>AP-176：系统变量表的一行（key/value）。</summary>
public sealed record SystemVariableDto(string Key, string Value, DateTime UpdatedAtUtc);

/// <summary>AP-176：新增或修改变量值。</summary>
public sealed record UpdateSystemVariableRequest(string Value);
