import { useSyncExternalStore } from "react";

/** AP-132: 顶部状态统计栏自动刷新间隔可配置，默认 3 秒（原固定 1 秒）。 */
export const DEFAULT_STATS_REFRESH_MS = 3000;
export const MIN_STATS_REFRESH_SECONDS = 1;
export const MAX_STATS_REFRESH_SECONDS = 60;

const STORAGE_KEY = "jl:stats-refresh-ms";
const CHANGE_EVENT = "jl:stats-refresh-change";

function readStorage(): number {
  if (typeof window === "undefined") return DEFAULT_STATS_REFRESH_MS;
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return DEFAULT_STATS_REFRESH_MS;
    const ms = Number(raw);
    if (!Number.isFinite(ms)) return DEFAULT_STATS_REFRESH_MS;
    return Math.min(MAX_STATS_REFRESH_SECONDS * 1000, Math.max(MIN_STATS_REFRESH_SECONDS * 1000, Math.round(ms)));
  } catch {
    return DEFAULT_STATS_REFRESH_MS;
  }
}

let snapshot = readStorage();

export function saveStatsRefreshMs(ms: number): number {
  const clamped = Math.min(MAX_STATS_REFRESH_SECONDS * 1000, Math.max(MIN_STATS_REFRESH_SECONDS * 1000, Math.round(ms)));
  snapshot = clamped;
  if (typeof window !== "undefined") {
    try { window.localStorage.setItem(STORAGE_KEY, String(clamped)); } catch { /* 忽略存储不可用 */ }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
  return clamped;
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

export function useStatsRefreshMs(): number {
  return useSyncExternalStore(subscribe, () => snapshot, () => DEFAULT_STATS_REFRESH_MS);
}
