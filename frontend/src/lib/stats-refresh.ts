import { useSyncExternalStore } from "react";
import { getSystemVariable, setSystemVariable, subscribeSystemVariables } from "./system-variables";

/** AP-132: 顶部状态统计栏自动刷新间隔可配置，默认 3 秒（原固定 1 秒）。 */
export const DEFAULT_STATS_REFRESH_MS = 3000;
export const MIN_STATS_REFRESH_SECONDS = 1;
export const MAX_STATS_REFRESH_SECONDS = 60;

/** AP-176：该变量存放在后端系统变量表 SystemVariables（单表 key/value），不再用 localStorage 单独存一份。 */
export const STATS_REFRESH_SECONDS_VARIABLE = "stats.refreshSeconds";

function clampMs(ms: number): number {
  return Math.min(MAX_STATS_REFRESH_SECONDS * 1000, Math.max(MIN_STATS_REFRESH_SECONDS * 1000, Math.round(ms)));
}

/** 读取系统变量表里的刷新间隔（存的是秒），非法/缺失时回落到默认 3 秒。 */
export function readStatsRefreshMs(): number {
  const raw = getSystemVariable(STATS_REFRESH_SECONDS_VARIABLE, "");
  if (!raw) return DEFAULT_STATS_REFRESH_MS;
  const seconds = Number(raw);
  if (!Number.isFinite(seconds) || seconds <= 0) return DEFAULT_STATS_REFRESH_MS;
  return clampMs(seconds * 1000);
}

/** 保存刷新间隔（入参毫秒，系统变量表按秒存储）。非法输入不写入。 */
export function saveStatsRefreshMs(ms: number): number {
  if (!Number.isFinite(ms)) return readStatsRefreshMs();
  const seconds = Math.round(clampMs(ms) / 1000);
  if (getSystemVariable(STATS_REFRESH_SECONDS_VARIABLE, "") !== String(seconds)) {
    setSystemVariable(STATS_REFRESH_SECONDS_VARIABLE, String(seconds));
  }
  return seconds * 1000;
}

export function useStatsRefreshMs(): number {
  return useSyncExternalStore(
    subscribeSystemVariables,
    () => readStatsRefreshMs(),
    () => DEFAULT_STATS_REFRESH_MS,
  );
}
