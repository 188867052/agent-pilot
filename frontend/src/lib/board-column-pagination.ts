import { useEffect, useState } from "react";
import { persistUiSetting } from "./ui-settings";

/**
 * AP-363：看板状态栏「每页显示几个状态」的配置，默认 5 个，可在本页设置按钮中配置。
 * 独立存于数据库界面配置项 `board-column-pagination`（ScopeKey='global'，所有用户共享），
 * localStorage 仅作首屏缓存；不影响状态列的显示/隐藏配置（board-columns）。
 */
export const BOARD_COLUMN_PAGE_SIZE_STORAGE_KEY = "jl:board-column-pagination";
export const DEFAULT_BOARD_COLUMN_PAGE_SIZE = 5;
export const MIN_BOARD_COLUMN_PAGE_SIZE = 1;
export const MAX_BOARD_COLUMN_PAGE_SIZE = 9;
const CHANGE_EVENT = "jl:board-column-pagination-change";

export function normalizeBoardColumnPageSize(value: unknown): number {
  const parsed = typeof value === "number" ? value : Number(value);
  if (!Number.isFinite(parsed)) return DEFAULT_BOARD_COLUMN_PAGE_SIZE;
  return Math.min(MAX_BOARD_COLUMN_PAGE_SIZE, Math.max(MIN_BOARD_COLUMN_PAGE_SIZE, Math.trunc(parsed)));
}

export function getBoardColumnPageSize(): number {
  try {
    const raw = window.localStorage.getItem(BOARD_COLUMN_PAGE_SIZE_STORAGE_KEY);
    if (raw) return normalizeBoardColumnPageSize(JSON.parse(raw).pageSize);
  } catch {
    // 损坏的本地缓存回退默认值。
  }
  return DEFAULT_BOARD_COLUMN_PAGE_SIZE;
}

export function saveBoardColumnPageSize(pageSize: number): number {
  const next = normalizeBoardColumnPageSize(pageSize);
  try {
    window.localStorage.setItem(BOARD_COLUMN_PAGE_SIZE_STORAGE_KEY, JSON.stringify({ pageSize: next }));
  } catch {
    // 隐私模式下忽略本地缓存失败（服务端仍会保存）。
  }
  persistUiSetting("board-column-pagination", { pageSize: next });
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: { pageSize: next } }));
  return next;
}

export function useBoardColumnPageSize(): number {
  const [pageSize, setPageSize] = useState(getBoardColumnPageSize);
  useEffect(() => {
    const onChange = () => setPageSize(getBoardColumnPageSize());
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return pageSize;
}
