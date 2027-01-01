import { useRef } from "react";
import { registerDropdownToggle } from "../lib/dropdown-registry";

export interface SingleSelectOption {
  value: string;
  label: string;
}

interface SingleSelectProps {
  value: string;
  options: SingleSelectOption[];
  onChange: (value: string) => void;
  className?: string;
  ariaLabel?: string;
}

/**
 * JIRA-35: 基于 <details> 的单选下拉，与 MultiSelect 共用互斥注册表，
 * 保证同一时刻筛选栏只有一个下拉展开（原生 <select> 无法被 JS 收起）。
 */
export default function SingleSelect({ value, options, onChange, className = "", ariaLabel }: SingleSelectProps) {
  const detailsRef = useRef<HTMLDetailsElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const current = options.find((option) => option.value === value);
  const summary = current?.label ?? options[0]?.label ?? "";

  const choose = (next: string) => {
    onChange(next);
    // 选中后收起自身。
    if (detailsRef.current) detailsRef.current.open = false;
  };

  // AP-206：触发器贴近视口右缘时，面板翻转为右对齐，避免越出屏幕。
  const handleToggle = () => {
    registerDropdownToggle(detailsRef.current);
    const menu = menuRef.current;
    if (menu && detailsRef.current?.open) {
      menu.classList.toggle("align-right", menu.getBoundingClientRect().right > window.innerWidth - 8);
    }
  };

  return (
    <details
      className={`multi-select single-select ${className}`.trim()}
      ref={detailsRef}
      onToggle={handleToggle}
      aria-label={ariaLabel}
    >
      <summary title={summary}>
        {summary}
        <span aria-hidden="true">▾</span>
      </summary>
      <div className="multi-select-menu" ref={menuRef}>
        {options.map((option) => (
          <button
            type="button"
            key={option.value}
            className={`multi-select-option single-option ${option.value === value ? "active" : ""}`}
            onClick={() => choose(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    </details>
  );
}
