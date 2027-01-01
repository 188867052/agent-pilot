import type { SortField } from "./sort-issues";
import { persistUiSetting } from "./ui-settings";

/** AP-108: 全局 issue 列表可自定义显示字段与顺序。 */
export type IssueColumnKey = Extract<
  SortField,
  "project" | "key" | "title" | "type" | "priority" | "column" | "assignee" | "points" | "created" | "updated"
>;

export interface IssueColumnDef {
  key: IssueColumnKey;
  label: string;
}

export const ISSUE_COLUMNS: IssueColumnDef[] = [
  { key: "project", label: "项目" },
  { key: "key", label: "编号" },
  { key: "title", label: "标题" },
  { key: "type", label: "类型" },
  { key: "priority", label: "优先级" },
  { key: "column", label: "状态" },
  { key: "assignee", label: "负责人" },
  { key: "points", label: "故事点" },
  { key: "created", label: "创建时间" },
  { key: "updated", label: "更新时间" },
];

export const DEFAULT_COLUMN_ORDER: IssueColumnKey[] = ISSUE_COLUMNS.map((col) => col.key);
export const DEFAULT_VISIBLE_COLUMNS: IssueColumnKey[] = [
  "project",
  "key",
  "title",
  "type",
  "priority",
  "column",
  "assignee",
  "created",
];
export const COLUMN_CONFIG_KEY = "jl:global-list-columns";

export interface TableColumnConfig {
  order: IssueColumnKey[];
  visible: IssueColumnKey[];
}

const ALL_KEYS = new Set<string>(DEFAULT_COLUMN_ORDER);

function normalizeKeys(keys: unknown, fallback: IssueColumnKey[]): IssueColumnKey[] {
  if (!Array.isArray(keys)) return [...fallback];
  const seen = new Set<string>();
  const result: IssueColumnKey[] = [];
  for (const key of keys) {
    if (typeof key === "string" && ALL_KEYS.has(key) && !seen.has(key)) {
      seen.add(key);
      result.push(key as IssueColumnKey);
    }
  }
  for (const key of fallback) {
    if (!seen.has(key)) {
      seen.add(key);
      result.push(key);
    }
  }
  return result;
}

export function defaultColumnConfig(): TableColumnConfig {
  return { order: [...DEFAULT_COLUMN_ORDER], visible: [...DEFAULT_VISIBLE_COLUMNS] };
}

export function loadColumnConfig(): TableColumnConfig {
  try {
    const raw = window.localStorage.getItem(COLUMN_CONFIG_KEY);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return defaultColumnConfig();
    const rawOrder = Array.isArray(parsed.order) ? parsed.order : [];
    // AP-207: 新增「创建时间」列后，旧版本地配置自动把该列补到可见列表末尾。
    const order = normalizeKeys(parsed.order, DEFAULT_COLUMN_ORDER);
    // 隐藏列是合法配置，不能用默认可见列补齐；仅在配置缺失时回退到默认。
    const fallback = Array.isArray(parsed.visible) ? [order[0]] : DEFAULT_VISIBLE_COLUMNS;
    const visible = normalizeKeys(parsed.visible, fallback).filter((key) => order.includes(key));
    if (Array.isArray(parsed.visible) && !rawOrder.includes("created") && !visible.includes("created")) {
      visible.push("created");
    }
    return { order, visible };
  } catch {
    return defaultColumnConfig();
  }
}

export function saveColumnConfig(config: TableColumnConfig): void {
  try {
    window.localStorage.setItem(COLUMN_CONFIG_KEY, JSON.stringify(config));
  } catch {
    // 隐私模式下 localStorage 不可用时仍可在当前会话中生效。
  }
  // AP-253：列配置按登录用户落库（localStorage 仅作首屏缓存）。
  persistUiSetting("table-columns", config);
}
