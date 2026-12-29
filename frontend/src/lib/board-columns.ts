import { useEffect, useState } from "react";
import { STATUS_CATEGORIES, getStatusConfig } from "./status-config";
import type { ColumnCategory } from "./types";
import { persistUiSetting } from "./ui-settings";

/**
 * AP-284：看板右上角「状态卡片显示设置」的显隐配置，独立存于数据库界面配置项 `board-columns`
 * （ScopeKey='global'，所有用户共享），localStorage 仅作首屏缓存。
 * 与 `status-config.enabled` 解耦：看板隐藏某状态列不再影响问题详情页的状态下拉（AP-294）。
 */
export interface BoardColumnsConfig {
  hidden: ColumnCategory[];
}

export const BOARD_COLUMNS_STORAGE_KEY = "jl:board-columns";
const CHANGE_EVENT = "jl:board-columns-change";

/** 规范化隐藏列表：仅保留合法状态类别并保持固定顺序；至少保留一个可见状态列。 */
export function normalizeBoardColumnsConfig(config: unknown): BoardColumnsConfig {
  const rawHidden = (config as { hidden?: unknown } | null)?.hidden;
  const hidden = Array.isArray(rawHidden)
    ? STATUS_CATEGORIES.filter((category) => rawHidden.includes(category))
    : [];
  if (hidden.length >= STATUS_CATEGORIES.length) {
    return { hidden: STATUS_CATEGORIES.slice(0, -1) };
  }
  return { hidden };
}

export function getBoardColumnsConfig(): BoardColumnsConfig {
  try {
    const raw = window.localStorage.getItem(BOARD_COLUMNS_STORAGE_KEY);
    if (raw) return normalizeBoardColumnsConfig(JSON.parse(raw));
  } catch {
    // 损坏的本地缓存按迁移逻辑处理。
  }
  // AP-284：首次读取兼容旧版实现——此前看板隐藏列复用 status-config.enabled=false，迁移过来。
  const legacyEnabled = getStatusConfig().enabled;
  return normalizeBoardColumnsConfig({
    hidden: STATUS_CATEGORIES.filter((category) => legacyEnabled?.[category] === false)
  });
}

export function saveBoardColumnsConfig(config: BoardColumnsConfig): void {
  const next = normalizeBoardColumnsConfig(config);
  try {
    window.localStorage.setItem(BOARD_COLUMNS_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // 隐私模式下忽略本地缓存失败（服务端仍会保存）。
  }
  persistUiSetting("board-columns", next);
  window.dispatchEvent(new CustomEvent(CHANGE_EVENT, { detail: next }));
}

export function isBoardColumnVisible(config: BoardColumnsConfig, category: ColumnCategory): boolean {
  return !config.hidden.includes(category);
}

export function useBoardColumnsConfig(): BoardColumnsConfig {
  const [config, setConfig] = useState<BoardColumnsConfig>(getBoardColumnsConfig);
  useEffect(() => {
    const onChange = () => setConfig(getBoardColumnsConfig());
    window.addEventListener(CHANGE_EVENT, onChange);
    window.addEventListener("storage", onChange);
    return () => {
      window.removeEventListener(CHANGE_EVENT, onChange);
      window.removeEventListener("storage", onChange);
    };
  }, []);
  return config;
}
