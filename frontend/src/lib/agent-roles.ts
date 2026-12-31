import { useEffect, useState } from "react";
import { persistUiSetting } from "./ui-settings";

/**
 * AP-364：Agent 项目角色字典（Agent 状态页「类型」收敛为「项目角色」）。
 * 默认白名单与后端 AgentProjectRoles 常量一致；Agent 状态页「项目角色」配置入口可启用 / 停用角色，
 * 结果存入数据库界面配置项 `agent-roles`（全局共享，所有用户同一份），localStorage 仅作首屏缓存。
 */
export const ALL_AGENT_PROJECT_ROLES = ["架构评审 Agent", "Release Agent", "开发 Agent", "测试 Agent"] as const;

export const DEFAULT_AGENT_ROLES: string[] = [...ALL_AGENT_PROJECT_ROLES];

/** 旧「类型 / 运行端」取值到项目角色的归一映射（与后端 AgentProjectRoles.LegacyAliases 一致，仅作离线兜底）。 */
export const LEGACY_AGENT_TYPE_ALIASES: Record<string, string> = {
  workbuddy: "开发 Agent",
  "work buddy": "开发 Agent",
  general: "开发 Agent",
  ai: "开发 Agent",
  "ai agent": "开发 Agent",
  "千问go": "开发 Agent",
  cloud: "开发 Agent",
  "开发": "开发 Agent",
  development: "开发 Agent",
  "releaseagent": "Release Agent",
  "release": "Release Agent",
  "release agent": "Release Agent",
  "架构评审": "架构评审 Agent",
  "架构评审 agent": "架构评审 Agent",
  architecturereview: "架构评审 Agent",
  "测试": "测试 Agent",
  "测试 agent": "测试 Agent",
  testing: "测试 Agent"
};

export const AGENT_ROLES_STORAGE_KEY = "jl:agent-roles";
const CHANGE_EVENT = "jl:agent-roles-change";

/** 归一 agentType：已是白名单角色原样返回；旧类型 / 别名映射为项目角色；未知值原样返回（展示不丢数据）。 */
export function normalizeAgentRole(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed) return "开发 Agent";
  if (DEFAULT_AGENT_ROLES.includes(trimmed)) return trimmed;
  const alias = LEGACY_AGENT_TYPE_ALIASES[trimmed.toLowerCase()];
  return alias ?? trimmed;
}

/** 读取启用的 Agent 项目角色（按配置顺序；损坏 / 空配置回退默认白名单）。 */
export function getAgentRoles(): string[] {
  try {
    const raw = window.localStorage.getItem(AGENT_ROLES_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        const roles = parsed
          .filter((item): item is string => typeof item === "string")
          .map((item) => item.trim())
          .filter((item) => DEFAULT_AGENT_ROLES.includes(item));
        if (roles.length > 0) return [...new Set(roles)];
      }
    }
  } catch {
    // 损坏的本地缓存按默认值处理。
  }
  return [...DEFAULT_AGENT_ROLES];
}

/** 保存启用的 Agent 项目角色：写本地缓存后同步到数据库配置项 agent-roles（全局共享）。 */
export function saveAgentRoles(roles: string[]): string[] {
  const next = [...new Set(roles.map((item) => item.trim()).filter((item) => DEFAULT_AGENT_ROLES.includes(item)))];
  const value = next.length > 0 ? next : [...DEFAULT_AGENT_ROLES];
  try {
    window.localStorage.setItem(AGENT_ROLES_STORAGE_KEY, JSON.stringify(value));
  } catch {
    // 隐私模式下忽略本地缓存失败（服务端仍会保存）。
  }
  persistUiSetting("agent-roles", value);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: value }));
  return value;
}

/** 订阅 Agent 项目角色配置（含服务端加载完成 / 其他标签页修改）。 */
export function useAgentRoles(): [string[], (roles: string[]) => void] {
  const [roles, setRoles] = useState<string[]>(() => getAgentRoles());
  useEffect(() => {
    const onChange = () => setRoles(getAgentRoles());
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  const update = (value: string[]) => setRoles(saveAgentRoles(value));
  return [roles, update];
}
