import { useEffect, useState } from "react";
import { statusNameLabel } from "./enums";
import type { ColumnCategory } from "./types";

/** AP-138: Ticket 状态全局可配置（显示名称与启用开关），默认与后端列定义一致。 */
export const STATUS_CATEGORIES: ColumnCategory[] = ["Draft", "Todo", "InProgress", "Done", "Closed"];

export const DEFAULT_STATUS_LABELS: Record<ColumnCategory, string> = {
  Draft: "Draft",
  Todo: "To Do",
  InProgress: "In Progress",
  Done: "Done",
  Closed: "Closed"
};

export interface StatusConfig {
  labels: Record<ColumnCategory, string>;
  enabled: Record<ColumnCategory, boolean>;
}

export const DEFAULT_STATUS_CONFIG: StatusConfig = {
  labels: { ...DEFAULT_STATUS_LABELS },
  enabled: { Draft: true, Todo: true, InProgress: true, Done: true, Closed: true }
};

const STORAGE_KEY = "jl:status-config";
const CHANGE_EVENT = "jl:status-config";

export function getStatusConfig(): StatusConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { labels: { ...DEFAULT_STATUS_LABELS }, enabled: { ...DEFAULT_STATUS_CONFIG.enabled } };
    const parsed = JSON.parse(raw);
    const labels = { ...DEFAULT_STATUS_LABELS };
    const enabled = { ...DEFAULT_STATUS_CONFIG.enabled };
    for (const category of STATUS_CATEGORIES) {
      if (typeof parsed?.labels?.[category] === "string" && parsed.labels[category].trim()) {
        labels[category] = parsed.labels[category].trim();
      }
      if (typeof parsed?.enabled?.[category] === "boolean") enabled[category] = parsed.enabled[category];
    }
    return { labels, enabled };
  } catch {
    return { labels: { ...DEFAULT_STATUS_LABELS }, enabled: { ...DEFAULT_STATUS_CONFIG.enabled } };
  }
}

export function saveStatusConfig(config: StatusConfig): void {
  const labels = { ...DEFAULT_STATUS_LABELS };
  const enabled = { ...DEFAULT_STATUS_CONFIG.enabled };
  for (const category of STATUS_CATEGORIES) {
    labels[category] = config.labels[category]?.trim() || DEFAULT_STATUS_LABELS[category];
    enabled[category] = config.enabled[category] !== false;
  }
  const next: StatusConfig = { labels, enabled };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式忽略。
  }
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

export function statusLabel(category: ColumnCategory, fallback?: string): string {
  const label = getStatusConfig().labels[category]?.trim();
  return label || fallback || DEFAULT_STATUS_LABELS[category];
}

/** AP-143: 统一「配置标签优先、列原名兜底」解析，供看板列标题与状态下拉共用。 */
export function resolveStatusLabel(
  config: StatusConfig,
  category: ColumnCategory,
  fallback?: string
): string {
  return config.labels[category]?.trim() || fallback || DEFAULT_STATUS_LABELS[category];
}

/** AP-143: 顶部全局统计与项目卡片统计共用同一套显示文案（默认 To Do 显示大写 TODO）。 */
export function resolveStatLabel(config: StatusConfig, category: ColumnCategory): string {
  const label = resolveStatusLabel(config, category);
  return category === "Todo" && label === DEFAULT_STATUS_LABELS.Todo ? "TODO" : label;
}

/** AP-141: 设置里自定义的状态显示文字；未自定义时返回 undefined，交给默认中文映射兜底。 */
export function customStatusLabel(config: StatusConfig, category: ColumnCategory): string | undefined {
  const label = config.labels[category]?.trim();
  return label && label !== DEFAULT_STATUS_LABELS[category] ? label : undefined;
}

/** AP-141: 状态显示文字统一解析——设置里的自定义文字 > 默认中文映射 > 列原名。 */
export function resolveDisplayStatusLabel(
  config: StatusConfig,
  category: ColumnCategory,
  fallback?: string
): string {
  return customStatusLabel(config, category) ?? statusNameLabel(fallback ?? DEFAULT_STATUS_LABELS[category], category);
}

export function isStatusEnabled(category: ColumnCategory): boolean {
  return getStatusConfig().enabled[category] !== false;
}

export function useStatusConfig(): StatusConfig {
  const [config, setConfig] = useState<StatusConfig>(getStatusConfig);
  useEffect(() => {
    const onChange = () => setConfig(getStatusConfig());
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return config;
}
