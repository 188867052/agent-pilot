import { useSyncExternalStore } from "react";
import { apiRequest } from "../api";

/**
 * AP-176：系统变量表（后端 SystemVariables 单表 key/value）的前端读写封装。
 *
 * 所有系统级变量（如「状态统计自动刷新间隔」「最近访问最多显示条数」）统一存放在后端的系统变量表里，
 * 不再各自使用 localStorage 或各建一张表；这里保留一份本地缓存用于首屏同步读取，登录后由
 * loadSystemVariables() 从 /api/system-variables 拉取最新值覆盖，写入时乐观更新并 PUT 回服务端。
 */
export interface SystemVariableDto {
  key: string;
  value: string;
  updatedAtUtc: string;
}

const CACHE_KEY = "jl:system-variables";
const CHANGE_EVENT = "jl:system-variables-change";

/**
 * AP-176 追评：一次性清理旧实现遗留的本地存储（早期每个变量单独存一份的「老表」）。
 * 幂等：模块加载时仅删除两个已知旧键，之后统一由后端系统变量表接管。
 */
function cleanupLegacyVariableStorage() {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.removeItem("jl:stats-refresh-ms");
    window.localStorage.removeItem("jl:recent-issues-limit");
  } catch {
    // 隐私模式下忽略清理失败。
  }
}

cleanupLegacyVariableStorage();

function readCache(): Record<string, string> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
    const result: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed)) {
      if (typeof value === "string") result[key] = value;
    }
    return result;
  } catch {
    return {};
  }
}

let snapshot: Record<string, string> = readCache();
let inFlight: Promise<void> | null = null;

function emit() {
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(CACHE_KEY, JSON.stringify(snapshot));
    } catch {
      // 隐私模式下忽略本地缓存失败。
    }
    window.dispatchEvent(new Event(CHANGE_EVENT));
  }
}

/** 从后端系统变量表拉取全部变量并刷新本地缓存；失败时保留上一次缓存（或各变量的默认值）。 */
export function loadSystemVariables(force = false): Promise<void> {
  if (inFlight && !force) return inFlight;
  inFlight = apiRequest<SystemVariableDto[]>("/system-variables")
    .then((rows) => {
      const next: Record<string, string> = { ...snapshot };
      for (const row of rows ?? []) {
        if (row && typeof row.key === "string" && typeof row.value === "string") next[row.key] = row.value;
      }
      snapshot = next;
      emit();
    })
    .catch(() => {
      // 接口不可用（未登录 / 离线）时保持现有缓存，各使用方回落到默认值。
    })
    .finally(() => {
      inFlight = null;
    });
  return inFlight;
}

export function getSystemVariable(key: string, fallback = ""): string {
  return snapshot[key] ?? fallback;
}

/** 写入单个系统变量：先乐观更新本地快照并通知订阅者，再 PUT 到后端；失败时重新拉取以回滚。 */
export function setSystemVariable(key: string, value: string): void {
  snapshot = { ...snapshot, [key]: value };
  emit();
  apiRequest(`/system-variables/${encodeURIComponent(key)}`, {
    method: "PUT",
    body: JSON.stringify({ value })
  })
    .then(() => loadSystemVariables(true))
    .catch(() => {
      void loadSystemVariables(true);
    });
}

export function subscribeSystemVariables(onChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const handler = () => onChange();
  window.addEventListener(CHANGE_EVENT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(CHANGE_EVENT, handler);
    window.removeEventListener("storage", handler);
  };
}

/** 订阅某个系统变量（值变化时触发重渲染）。 */
export function useSystemVariable(key: string, fallback = ""): string {
  return useSyncExternalStore(
    subscribeSystemVariables,
    () => snapshot[key] ?? fallback,
    () => fallback
  );
}
