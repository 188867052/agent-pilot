import { useEffect, useState } from "react";
import { statusNameLabel } from "./enums";
import type { ColumnCategory } from "./types";

/** AP-138: Ticket 状态全局可配置（显示名称与启用开关），默认与后端列定义一致。 */
export const STATUS_CATEGORIES: ColumnCategory[] = ["Draft", "Todo", "InProgress", "Done", "Closed"];

/** 后端列名（英文），用于兼容反查变更历史等旧数据中的状态文字。 */
export const STATUS_COLUMN_NAMES: Record<ColumnCategory, string> = {
  Draft: "Draft",
  Todo: "To Do",
  InProgress: "In Progress",
  Done: "Done",
  Closed: "Closed"
};

/** AP-222: 显示名称默认就是中文，与设置页「状态」列的中文名一致，不再出现中英颠倒。 */
export const DEFAULT_STATUS_LABELS: Record<ColumnCategory, string> = {
  Draft: "草稿",
  Todo: "待办",
  InProgress: "进行中",
  Done: "已完成",
  Closed: "已关闭"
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

/** AP-222: 兼容历史配置中保存的英文列名，自动迁移为中文默认名；用户自定义中文保持原样。 */
function normalizeLabel(category: ColumnCategory, raw?: string | null): string {
  const value = raw?.trim();
  if (!value || value === STATUS_COLUMN_NAMES[category]) return DEFAULT_STATUS_LABELS[category];
  return value;
}

export function getStatusConfig(): StatusConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { labels: { ...DEFAULT_STATUS_LABELS }, enabled: { ...DEFAULT_STATUS_CONFIG.enabled } };
    const parsed = JSON.parse(raw);
    const labels = { ...DEFAULT_STATUS_LABELS };
    const enabled = { ...DEFAULT_STATUS_CONFIG.enabled };
    for (const category of STATUS_CATEGORIES) {
      labels[category] = normalizeLabel(category, parsed?.labels?.[category]);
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
    labels[category] = normalizeLabel(category, config.labels[category]);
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
  return customStatusLabel(config, category) ?? statusNameLabel(fallback ?? STATUS_COLUMN_NAMES[category], category);
}

/** AP-204: 状态的默认中文名（不受设置自定义影响），供设置面板标识列展示。 */
export function defaultStatusDisplayName(category: ColumnCategory): string {
  return DEFAULT_STATUS_LABELS[category];
}

/** AP-204/AP-222: 把后端返回的英文列名或中文默认名反查类别，再走统一入口解析显示文字。 */
export function statusDisplayNameByLabel(config: StatusConfig, name: string | null | undefined): string | null | undefined {
  if (name == null) return name;
  const trimmed = name.trim();
  const category = STATUS_CATEGORIES.find((item) =>
    STATUS_COLUMN_NAMES[item] === trimmed || DEFAULT_STATUS_LABELS[item] === trimmed);
  return category ? resolveDisplayStatusLabel(config, category, name) : name;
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
