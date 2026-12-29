import { useEffect, useRef, useState } from "react";
import {
  DEFAULT_STATUS_CONFIG,
  resolveDisplayStatusLabel,
  saveStatusConfig,
  useStatusConfig
} from "../lib/status-config";
import type { ColumnCategory } from "../lib/types";

interface BoardColumnSettingsProps {
  categories: { category: ColumnCategory; name: string }[];
}

/** AP-284: 看板右上角状态卡片显示/隐藏设置，与全局「状态配置」共用持久化入口。 */
export default function BoardColumnSettings({ categories }: BoardColumnSettingsProps) {
  const statusConfig = useStatusConfig();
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

  const enabledCount = categories.filter((col) => statusConfig.enabled[col.category] !== false).length;

  const toggle = (category: ColumnCategory, checked: boolean) => {
    if (!checked && enabledCount <= 1) return;
    saveStatusConfig({ ...statusConfig, enabled: { ...statusConfig.enabled, [category]: checked } });
  };

  return (
    <div className="board-column-settings" ref={rootRef}>
      <button
        type="button"
        className="icon-button"
        aria-label="状态卡片显示设置"
        aria-expanded={open}
        title="设置状态卡片显示/隐藏"
        onClick={() => setOpen((value) => !value)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="3" />
          <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09a1.65 1.65 0 0 0-1-1.51 1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09a1.65 1.65 0 0 0 1.51-1 1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
        </svg>
      </button>
      {open ? (
        <div className="board-column-settings-popover panel" role="dialog" aria-label="状态卡片显示设置">
          <div className="board-column-settings-head">
            <strong>状态卡片显示设置</strong>
            <button
              type="button"
              className="link-button"
              onClick={() => saveStatusConfig({ ...statusConfig, enabled: { ...DEFAULT_STATUS_CONFIG.enabled } })}
            >
              全部显示
            </button>
          </div>
          <p className="muted tiny">勾选需要显示的状态列，至少保留一个。</p>
          <div className="board-column-settings-list">
            {categories.map((col) => {
              const isOn = statusConfig.enabled[col.category] !== false;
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
        </div>
      ) : null}
    </div>
  );
}
