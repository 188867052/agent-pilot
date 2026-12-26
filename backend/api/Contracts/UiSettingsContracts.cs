namespace AgentPilot.Api.Contracts;

/// <summary>AP-253：界面展示配置项（key/value，value 为 JSON 文本）。</summary>
public sealed record UiSettingDto(string Key, string Value);

/// <summary>AP-253：保存某一项界面展示配置。</summary>
public sealed record UpdateUiSettingRequest(string Value);
