import { useSyncExternalStore } from "react";

/** AP-153: 页面上方展示的最近访问 issue（本地保存，跨页面/刷新保留）。 */
export interface RecentIssue {
  key: string;
  title: string;
  visitedAtUtc: string;
}

const STORAGE_KEY = "jl:recent-issues";
const CHANGE_EVENT = "jl:recent-issues-change";
/** AP-160: 最近访问默认最多显示 5 条，可在系统设置中配置。 */
export const DEFAULT_RECENT_LIMIT = 5;
export const MIN_RECENT_LIMIT = 1;
export const MAX_RECENT_LIMIT = 20;
const LIMIT_STORAGE_KEY = "jl:recent-issues-limit";
const EMPTY: RecentIssue[] = [];

function clampLimit(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_RECENT_LIMIT;
  return Math.min(MAX_RECENT_LIMIT, Math.max(MIN_RECENT_LIMIT, Math.round(value)));
}

function readLimit(): number {
  if (typeof window === "undefined") return DEFAULT_RECENT_LIMIT;
  try {
    const raw = window.localStorage.getItem(LIMIT_STORAGE_KEY);
    if (!raw) return DEFAULT_RECENT_LIMIT;
    return clampLimit(Number(raw));
  } catch {
    return DEFAULT_RECENT_LIMIT;
  }
}

let limitSnapshot: number = readLimit();

export function getRecentLimit(): number {
  return limitSnapshot;
}

export function saveRecentLimit(value: number): number {
  const clamped = clampLimit(value);
  limitSnapshot = clamped;
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(LIMIT_STORAGE_KEY, String(clamped));
    } catch {
      // 隐私模式下忽略存储失败。
    }
    notify();
  }
  return clamped;
}

function readStorage(): RecentIssue[] {
  if (typeof window === "undefined") return EMPTY;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY;
    return parsed
      .filter((item): item is RecentIssue =>
        Boolean(item) && typeof item.key === "string" && typeof item.title === "string")
      .slice(0, limitSnapshot);
  } catch {
    return EMPTY;
  }
}

let snapshot: RecentIssue[] = readStorage();

function notify() {
  snapshot = readStorage();
  if (typeof window !== "undefined") window.dispatchEvent(new Event(CHANGE_EVENT));
}

export function recordRecentIssue(key: string, title: string): void {
  if (typeof window === "undefined" || !key) return;
  const existing = readStorage().filter((item) => item.key !== key);
  const next: RecentIssue[] = [{ key, title, visitedAtUtc: new Date().toISOString() }, ...existing]
    .slice(0, limitSnapshot);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式下忽略存储失败。
  }
  notify();
}

export function clearRecentIssues(): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // 隐私模式下忽略存储失败。
  }
  notify();
}

function subscribe(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handler = () => {
    limitSnapshot = readLimit();
    snapshot = readStorage();
    onChange();
  };
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

export function useRecentIssues(): RecentIssue[] {
  return useSyncExternalStore(subscribe, () => snapshot, () => EMPTY);
}

/** AP-160: 当前配置的最近访问最多显示条数，变化时触发订阅组件更新。 */
export function useRecentLimit(): number {
  return useSyncExternalStore(subscribe, () => limitSnapshot, () => DEFAULT_RECENT_LIMIT);
}
