import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import { statusNameLabel } from "./enums";
import type { ColumnCategory } from "./types";
import { persistUiSetting } from "./ui-settings";

/** AP-138: Ticket 状态全局可配置（显示名称与启用开关），默认与后端列定义一致。 */
export const STATUS_CATEGORIES: ColumnCategory[] = [
  "Draft",
  "Todo",
  "InProgress",
  "WaitingReply",
  "PendingRelease",
  "Testing",
  "PendingReview",
  "Closed",
];

/** 后端列名（英文），用于兼容反查变更历史等旧数据中的状态文字。 */
export const STATUS_COLUMN_NAMES: Record<ColumnCategory, string> = {
  Draft: "Draft",
  Todo: "Todo",
  InProgress: "In Progress",
  WaitingReply: "Waiting Reply",
  PendingRelease: "Pending Release",
  Testing: "Testing",
  PendingReview: "Pending Verification",
  Closed: "Closed",
};

/** AP-222: 显示名称默认就是中文，与设置页「状态」列的中文名一致，不再出现中英颠倒。 */
export const DEFAULT_STATUS_LABELS: Record<ColumnCategory, string> = {
  Draft: "草稿",
  Todo: "待办",
  InProgress: "进行中",
  WaitingReply: "待回复",
  PendingRelease: "待发布",
  Testing: "待测试",
  PendingReview: "待验收",
  Closed: "已关闭",
};

/** AP-289：顶部状态统计栏可单独配置显示哪几种状态（不含草稿与已关闭）。 */
export type StatCategory = "Todo" | "InProgress" | "WaitingReply" | "PendingRelease" | "Testing" | "PendingReview";
export const STAT_CATEGORIES: StatCategory[] = [
  "Todo",
  "InProgress",
  "WaitingReply",
  "PendingRelease",
  "Testing",
  "PendingReview",
];

export interface StatusConfig {
  labels: Record<ColumnCategory, string>;
  enabled: Record<ColumnCategory, boolean>;
  statsEnabled?: Record<StatCategory, boolean>;
  /** AP-293：隐藏顶部状态统计中数量为 0 的状态。 */
  statsHideZero?: boolean;
}

export const DEFAULT_STATUS_CONFIG: StatusConfig = {
  labels: { ...DEFAULT_STATUS_LABELS },
  enabled: {
    Draft: true,
    Todo: true,
    InProgress: true,
    WaitingReply: true,
    PendingRelease: true,
    Testing: true,
    PendingReview: true,
    Closed: true,
  },
  statsEnabled: {
    Todo: true,
    InProgress: true,
    WaitingReply: true,
    PendingRelease: true,
    Testing: true,
    PendingReview: true,
  },
  statsHideZero: false,
};

/** AP-303：后端统一状态字典条目（GET /api/status-dictionary），默认中文名与列名以它为准，本地常量仅作离线兜底。 */
export interface StatusDictionaryEntry {
  category: ColumnCategory;
  columnName: string;
  label: string;
  isDone?: boolean;
  aliases?: string[];
}

let remoteDictionary: Partial<Record<ColumnCategory, StatusDictionaryEntry>> = {};
let dictionaryRequested = false;

function defaultStatusLabels(): Record<ColumnCategory, string> {
  const labels = { ...DEFAULT_STATUS_LABELS };
  for (const category of STATUS_CATEGORIES) {
    const remote = remoteDictionary[category]?.label?.trim();
    if (remote) labels[category] = remote;
  }
  return labels;
}

/** AP-303：应用后端下发的状态字典（默认中文名 / 默认列名 / 别名），并通知订阅者刷新。 */
export function applyStatusDictionary(entries: StatusDictionaryEntry[]): void {
  const next: Partial<Record<ColumnCategory, StatusDictionaryEntry>> = {};
  for (const entry of entries) {
    if (STATUS_CATEGORIES.includes(entry.category) && entry.label?.trim()) next[entry.category] = entry;
  }
  remoteDictionary = next;
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT));
}

/** 仅供测试重置后端状态字典缓存。 */
export function resetStatusDictionary(): void {
  remoteDictionary = {};
  dictionaryRequested = false;
}

/** AP-303：从后端拉取状态字典（每个会话只拉一次；失败静默回退本地默认值）。 */
export async function loadStatusDictionary(): Promise<void> {
  if (dictionaryRequested) return;
  dictionaryRequested = true;
  try {
    const entries = await apiRequest<StatusDictionaryEntry[]>("/status-dictionary");
    if (Array.isArray(entries) && entries.length > 0) applyStatusDictionary(entries);
  } catch {
    dictionaryRequested = false;
  }
}

const STORAGE_KEY = "jl:status-config";
const CHANGE_EVENT = "jl:status-config";

/** AP-222/AP-268: 兼容旧版状态名（To Do / Done / Pending Review 及旧中文默认名），反查类别时一并识别。 */
const LEGACY_STATUS_COLUMN_NAMES: Partial<Record<ColumnCategory, string[]>> = {
  Todo: ["To Do"],
  PendingReview: ["Done", "Pending Review", "已完成"],
};

/** AP-222: 兼容历史配置中保存的英文列名，自动迁移为中文默认名；用户自定义中文保持原样。 */
function normalizeLabel(category: ColumnCategory, raw?: string | null): string {
  const value = raw?.trim();
  const defaultLabel = defaultStatusDisplayName(category);
  const isDefaultName =
    value === STATUS_COLUMN_NAMES[category] ||
    value === defaultLabel ||
    value === remoteDictionary[category]?.columnName ||
    (LEGACY_STATUS_COLUMN_NAMES[category]?.includes(value ?? "") ?? false);
  if (!value || isDefaultName) return defaultLabel;
  return value;
}

export function getStatusConfig(): StatusConfig {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) {
      return {
        labels: defaultStatusLabels(),
        enabled: { ...DEFAULT_STATUS_CONFIG.enabled },
        statsEnabled: { ...DEFAULT_STATUS_CONFIG.statsEnabled } as Record<StatCategory, boolean>,
        statsHideZero: DEFAULT_STATUS_CONFIG.statsHideZero,
      };
    }
    const parsed = JSON.parse(raw);
    const labels = defaultStatusLabels();
    const enabled = { ...DEFAULT_STATUS_CONFIG.enabled };
    const statsEnabled: Record<StatCategory, boolean> = { ...DEFAULT_STATUS_CONFIG.statsEnabled } as Record<
      StatCategory,
      boolean
    >;
    for (const category of STATUS_CATEGORIES) {
      // AP-222: 历史配置里 Done 类别改名为 PendingReview，读取时兼容旧键。
      const rawLabel = parsed?.labels?.[category] ?? (category === "PendingReview" ? parsed?.labels?.Done : undefined);
      const rawEnabled =
        parsed?.enabled?.[category] ?? (category === "PendingReview" ? parsed?.enabled?.Done : undefined);
      labels[category] = normalizeLabel(category, rawLabel);
      if (typeof rawEnabled === "boolean") enabled[category] = rawEnabled;
    }
    for (const category of STAT_CATEGORIES) {
      const raw =
        parsed?.statsEnabled?.[category] ?? (category === "PendingReview" ? parsed?.statsEnabled?.Done : undefined);
      if (typeof raw === "boolean") statsEnabled[category] = raw;
    }
    return { labels, enabled, statsEnabled, statsHideZero: parsed?.statsHideZero === true };
  } catch {
    return {
      labels: defaultStatusLabels(),
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled },
      statsEnabled: { ...DEFAULT_STATUS_CONFIG.statsEnabled } as Record<StatCategory, boolean>,
      statsHideZero: DEFAULT_STATUS_CONFIG.statsHideZero,
    };
  }
}

export function saveStatusConfig(config: StatusConfig): void {
  const labels = defaultStatusLabels();
  const enabled = { ...DEFAULT_STATUS_CONFIG.enabled };
  const statsEnabled: Record<StatCategory, boolean> = { ...DEFAULT_STATUS_CONFIG.statsEnabled } as Record<
    StatCategory,
    boolean
  >;
  for (const category of STATUS_CATEGORIES) {
    labels[category] = normalizeLabel(category, config.labels[category]);
    enabled[category] = config.enabled[category] !== false;
  }
  for (const category of STAT_CATEGORIES) {
    statsEnabled[category] = config.statsEnabled?.[category] !== false;
  }
  const statsHideZero = config.statsHideZero === true;
  const next: StatusConfig = { labels, enabled, statsEnabled, statsHideZero };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式忽略。
  }
  // AP-253：状态显示名与启用开关是全局配置，同步落库（localStorage 仅作首屏缓存）。
  persistUiSetting("status-config", next);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

/** AP-141: 设置里自定义的状态显示文字；未自定义时返回 undefined，交给默认中文映射兜底。 */
export function customStatusLabel(config: StatusConfig, category: ColumnCategory): string | undefined {
  const label = config.labels[category]?.trim();
  // AP-303：与后端字典默认名或本地默认名相同都视为“未自定义”，避免后端字典更新默认名后被旧默认值当成自定义。
  return label && label !== defaultStatusDisplayName(category) && label !== DEFAULT_STATUS_LABELS[category]
    ? label
    : undefined;
}

/** AP-141: 状态显示文字统一解析——设置里的自定义文字 > 默认中文映射 > 列原名。 */
export function resolveDisplayStatusLabel(config: StatusConfig, category: ColumnCategory, fallback?: string): string {
  const remote = remoteDictionary[category];
  return (
    customStatusLabel(config, category) ??
    remote?.label?.trim() ??
    statusNameLabel(fallback ?? STATUS_COLUMN_NAMES[category], category)
  );
}

/** AP-204: 状态的默认中文名（不受设置自定义影响），供设置面板标识列展示。 */
export function defaultStatusDisplayName(category: ColumnCategory): string {
  return remoteDictionary[category]?.label?.trim() || DEFAULT_STATUS_LABELS[category];
}

/** AP-204/AP-222: 把后端返回的英文列名或中文默认名反查类别，再走统一入口解析显示文字。 */
export function statusDisplayNameByLabel(
  config: StatusConfig,
  name: string | null | undefined,
): string | null | undefined {
  if (name == null) return name;
  const trimmed = name.trim();
  const category = STATUS_CATEGORIES.find(
    (item) =>
      STATUS_COLUMN_NAMES[item] === trimmed ||
      defaultStatusDisplayName(item) === trimmed ||
      remoteDictionary[item]?.columnName === trimmed ||
      (remoteDictionary[item]?.aliases?.includes(trimmed) ?? false) ||
      (LEGACY_STATUS_COLUMN_NAMES[item]?.includes(trimmed) ?? false),
  );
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
