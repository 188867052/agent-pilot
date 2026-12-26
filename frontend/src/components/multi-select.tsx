import { useRef } from "react";
import { registerDropdownToggle } from "../lib/dropdown-registry";

export interface MultiSelectOption {
  value: string;
  label: string;
}

interface MultiSelectProps {
  label: string;
  options: MultiSelectOption[];
  selected: string[];
  onChange: (values: string[]) => void;
}

/** 轻量多选下拉：<details> 原生展开收起，菜单里是可勾选的选项。 */
export default function MultiSelect({ label, options, selected, onChange }: MultiSelectProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);

  // AP-206：触发器贴近视口右缘时（窄分辨率看板页），面板翻转为右对齐，避免越出屏幕。
  const handleToggle = () => {
    registerDropdownToggle(detailsRef.current);
    const menu = menuRef.current;
    if (menu && detailsRef.current?.open) {
      menu.classList.toggle("align-right", menu.getBoundingClientRect().right > window.innerWidth - 8);
    }
  };

  const summary = selected.length === 0
    ? `全部${label}`
    : selected.length === 1
      ? options.find((option) => option.value === selected[0])?.label ?? `已选 1 项`
      : `${label} · 已选 ${selected.length} 项`;

  return (
    <details className="multi-select" ref={detailsRef} onToggle={handleToggle}>
      <summary title={summary}>{summary}<span aria-hidden="true">▾</span></summary>
      <div className="multi-select-menu" ref={menuRef}>
        <label className="multi-select-option all">
          <input
            type="checkbox"
            checked={options.length > 0 && selected.length === options.length}
            onChange={(event) => onChange(event.target.checked ? options.map((option) => option.value) : [])}
          />
          全部{label}
        </label>
        {options.map((option) => (
          <label className="multi-select-option" key={option.value}>
            <input
              type="checkbox"
              checked={selected.includes(option.value)}
              onChange={() => toggle(option.value)}
            />
            {option.label}
          </label>
        ))}
      </div>
    </details>
  );
}
