import { useSyncExternalStore } from "react";

/** AP-153: 页面上方展示的最近访问 issue（本地保存，跨页面/刷新保留）。 */
export interface RecentIssue {
  key: string;
  title: string;
  visitedAtUtc: string;
}

const STORAGE_KEY = "jl:recent-issues";
const CHANGE_EVENT = "jl:recent-issues-change";
const MAX_ITEMS = 6;
const EMPTY: RecentIssue[] = [];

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
      .slice(0, MAX_ITEMS);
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
    .slice(0, MAX_ITEMS);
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
