import { useEffect, useState } from "react";
import { persistUiSetting } from "./ui-settings";

/**
 * AP-354：设置页（SQL 性能统计 / Agent 状态 / 系统告警）的分页设置（每页条数），
 * 独立存于数据库界面配置项 `settings-pagination`（个人配置，按登录用户各存一份），localStorage 仅作首屏缓存。
 */
export type SettingsPageKey = "sqlPerformance" | "agentManagement" | "systemAlerts";

export interface SettingsPaginationConfig {
  sqlPerformance: number;
  agentManagement: number;
  systemAlerts: number;
}

/** 各设置页可选的每页条数与默认值。 */
export const SETTINGS_PAGE_SIZE_OPTIONS: Record<SettingsPageKey, readonly number[]> = {
  sqlPerformance: [10, 20, 50],
  agentManagement: [10, 20, 50],
  systemAlerts: [10, 20, 50],
};

export const DEFAULT_SETTINGS_PAGINATION: SettingsPaginationConfig = {
  sqlPerformance: 10,
  agentManagement: 20,
  systemAlerts: 20,
};

export const SETTINGS_PAGINATION_STORAGE_KEY = "jl:settings-pagination";
const CHANGE_EVENT = "jl:settings-pagination-change";

function normalizeOne(key: SettingsPageKey, value: unknown): number {
  const parsed = Number(value);
  return SETTINGS_PAGE_SIZE_OPTIONS[key].includes(parsed) ? parsed : DEFAULT_SETTINGS_PAGINATION[key];
}

export function normalizeSettingsPagination(config: unknown): SettingsPaginationConfig {
  const raw = (config ?? {}) as Record<string, unknown>;
  return {
    sqlPerformance: normalizeOne("sqlPerformance", raw.sqlPerformance),
    agentManagement: normalizeOne("agentManagement", raw.agentManagement),
    systemAlerts: normalizeOne("systemAlerts", raw.systemAlerts),
  };
}

export function getSettingsPagination(): SettingsPaginationConfig {
  try {
    const raw = window.localStorage.getItem(SETTINGS_PAGINATION_STORAGE_KEY);
    if (raw) return normalizeSettingsPagination(JSON.parse(raw));
  } catch {
    // 损坏的本地缓存按默认值处理。
  }
  return { ...DEFAULT_SETTINGS_PAGINATION };
}

/** 保存某一设置页的每页条数：写本地缓存后整份同步到数据库配置项 settings-pagination。 */
export function saveSettingsPageSize(page: SettingsPageKey, size: number): void {
  const next = normalizeSettingsPagination({ ...getSettingsPagination(), [page]: size });
  try {
    window.localStorage.setItem(SETTINGS_PAGINATION_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式下忽略本地缓存失败（服务端仍会保存）。
  }
  persistUiSetting("settings-pagination", next);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

/** 读取某个设置页的每页条数，并监听配置加载 / 其他标签页修改。返回 [pageSize, setPageSize]。 */
export function useSettingsPageSize(page: SettingsPageKey): [number, (size: number) => void] {
  const [size, setSize] = useState(() => getSettingsPagination()[page]);
  useEffect(() => {
    const onChange = () => setSize(getSettingsPagination()[page]);
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, [page]);
  const update = (value: number) => saveSettingsPageSize(page, value);
  return [size, update];
}
