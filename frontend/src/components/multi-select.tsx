import { useRef } from "react";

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

/**
 * 轻量多选下拉：<details> 原生展开收起，菜单里是可勾选的选项。
 * JIRA-35：同一时刻只允许一个下拉展开，打开当前会收起其他所有实例。
 */
let openDetails: HTMLDetailsElement | null = null;

export default function MultiSelect({ label, options, selected, onChange }: MultiSelectProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const toggle = (value: string) =>
    onChange(selected.includes(value) ? selected.filter((item) => item !== value) : [...selected, value]);

  const summary = selected.length === 0
    ? `全部${label}`
    : selected.length === 1
      ? options.find((option) => option.value === selected[0])?.label ?? `已选 1 项`
      : `${label} · 已选 ${selected.length} 项`;

  const handleToggle = () => {
    const current = detailsRef.current;
    if (!current) return;
    if (current.open) {
      // 当前展开：收起其他已展开的多选下拉。
      if (openDetails && openDetails !== current) openDetails.open = false;
      openDetails = current;
    } else if (openDetails === current) {
      openDetails = null;
    }
  };

  return (
    <details className="multi-select" ref={detailsRef} onToggle={handleToggle}>
      <summary title={summary}>{summary}<span aria-hidden="true">▾</span></summary>
      <div className="multi-select-menu">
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
