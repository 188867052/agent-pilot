import { useEffect, useRef, useState } from "react";
import {
  defaultColumnConfig,
  ISSUE_COLUMNS,
  type IssueColumnKey,
  type TableColumnConfig
} from "../lib/table-columns";

/** AP-108: 自定义全局 issue 列表的显示字段与顺序，配置持久化到浏览器本地。 */
export default function ColumnCustomizer({
  value,
  onChange
}: {
  value: TableColumnConfig;
  onChange: (next: TableColumnConfig) => void;
}) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  const toggle = (key: IssueColumnKey) => {
    const visible = value.visible.includes(key)
      ? value.visible.filter((item) => item !== key)
      : [...value.visible, key];
    // 至少保留一列显示，避免空表头。
    if (visible.length === 0) return;
    onChange({ ...value, visible });
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= value.order.length) return;
    const order = [...value.order];
    [order[index], order[target]] = [order[target], order[index]];
    onChange({ ...value, order });
  };

  return (
    <div className="column-customizer" ref={rootRef}>
      <button
        type="button"
        className={`button ghost small${open ? " active" : ""}`}
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => setOpen((current) => !current)}
      >
        自定义列
      </button>
      {open ? (
        <div className="column-customizer-panel" role="dialog" aria-label="自定义列">
          <div className="column-customizer-head">
            <strong>字段与顺序</strong>
            <button type="button" className="link-button" onClick={() => onChange(defaultColumnConfig())}>恢复默认</button>
          </div>
          <div className="column-customizer-list">
            {value.order.map((key, index) => {
              const def = ISSUE_COLUMNS.find((column) => column.key === key);
              if (!def) return null;
              return (
                <div className="column-customizer-row" key={key} data-column={key}>
                  <label className="checkbox">
                    <input
                      type="checkbox"
                      checked={value.visible.includes(key)}
                      onChange={() => toggle(key)}
                    />
                    {def.label}
                  </label>
                  <span className="column-customizer-actions">
                    <button type="button" aria-label={`上移${def.label}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                    <button type="button" aria-label={`下移${def.label}`} disabled={index === value.order.length - 1} onClick={() => move(index, 1)}>↓</button>
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
