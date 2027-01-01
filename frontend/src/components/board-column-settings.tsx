import { useEffect, useRef, useState } from "react";
import {
  MAX_BOARD_COLUMN_PAGE_SIZE,
  MIN_BOARD_COLUMN_PAGE_SIZE,
  saveBoardColumnPageSize,
  useBoardColumnPageSize,
} from "../lib/board-column-pagination";
import {
  getBoardColumnsConfig,
  isBoardColumnVisible,
  saveBoardColumnsConfig,
  useBoardColumnsConfig,
} from "../lib/board-columns";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { ColumnCategory } from "../lib/types";

interface BoardColumnSettingsProps {
  categories: { category: ColumnCategory; name: string }[];
}

/**
 * AP-284 / AP-363：看板右上角状态卡片显示/隐藏与每页状态数设置。
 * 显隐配置独立存于数据库界面配置项 board-columns（global 共享），与 status-config.enabled 解耦，
 * 隐藏看板列不再影响问题详情页的状态下拉（AP-294）；每页状态数存于 board-column-pagination（默认 5）。
 */
export default function BoardColumnSettings({ categories }: BoardColumnSettingsProps) {
  const statusConfig = useStatusConfig();
  const boardColumns = useBoardColumnsConfig();
  const columnPageSize = useBoardColumnPageSize();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (event: MouseEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  const enabledCount = categories.filter((col) => isBoardColumnVisible(boardColumns, col.category)).length;

  const toggle = (category: ColumnCategory, visible: boolean) => {
    if (!visible && enabledCount <= 1) return;
    const current = getBoardColumnsConfig();
    const hidden = visible ? current.hidden.filter((item) => item !== category) : [...current.hidden, category];
    saveBoardColumnsConfig({ hidden });
  };

  return (
    <div className="board-column-settings" ref={rootRef}>
      <button
        type="button"
        className="icon-button"
        aria-label="状态卡片显示设置"
        aria-expanded={open}
        title="设置状态卡片显示/隐藏（保存到数据库）"
        onClick={() => setOpen((value) => !value)}
      >
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
      {open ? (
        <div className="board-column-settings-popover panel" role="dialog" aria-label="状态卡片显示设置">
          <div className="board-column-settings-head">
            <strong>状态卡片显示设置</strong>
            <button type="button" className="link-button" onClick={() => saveBoardColumnsConfig({ hidden: [] })}>
              全部显示
            </button>
          </div>
          <p className="muted tiny">勾选需要显示的状态列，至少保留一个；设置将保存到数据库。</p>
          <div className="board-column-settings-list">
            {categories.map((col) => {
              const isOn = isBoardColumnVisible(boardColumns, col.category);
              const label = resolveDisplayStatusLabel(statusConfig, col.category, col.name);
              return (
                <label className="checkbox" key={col.category}>
                  <input
                    type="checkbox"
                    aria-label={`显示状态：${label}`}
                    checked={isOn}
                    disabled={enabledCount <= 1}
                    onChange={(event) => toggle(col.category, event.target.checked)}
                  />
                  <span className={`column-dot category-${col.category.toLowerCase()}`} />
                  <span>{label}</span>
                </label>
              );
            })}
          </div>
          <label className="board-column-page-size-field">
            <span>每页显示状态数</span>
            <select
              aria-label="每页显示状态数"
              value={columnPageSize}
              onChange={(event) => saveBoardColumnPageSize(Number(event.target.value))}
            >
              {Array.from(
                { length: MAX_BOARD_COLUMN_PAGE_SIZE - MIN_BOARD_COLUMN_PAGE_SIZE + 1 },
                (_, index) => MIN_BOARD_COLUMN_PAGE_SIZE + index,
              ).map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
        </div>
      ) : null}
    </div>
  );
}
