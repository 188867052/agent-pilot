/**
 * AP-194: 仪表盘专用图标集。
 *
 * 全局仪表盘与项目仪表盘的 KPI 卡片、面板标题此前只有文字，扫描成本高。
 * 这里提供一组线性风格图标：外层圆角柔和底色 + 内嵌 currentColor 线条图形，
 * 与站点既有蓝色基调、卡片圆角保持一致，并统一用 aria-hidden 避免读屏噪音。
 */

import type { ReactNode } from "react";

type DashIconName =
  | "total"
  | "open"
  | "done"
  | "unassigned"
  | "status"
  | "priority"
  | "type"
  | "assignee"
  | "trend"
  | "sprint"
  | "completion";

interface DashIconConfig {
  /** 图标线条颜色（同时决定底色淡色调） */
  color: string;
  /** 底色，取自 color 的低透明度版本 */
  bg: string;
  /** 图形路径，统一 24x24 网格、stroke 线性风格 */
  paths: ReactNode;
}

const STROKE = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.9,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

function withAlpha(hex: string, alpha: number): string {
  const r = parseInt(hex.slice(1, 3), 16);
  const g = parseInt(hex.slice(3, 5), 16);
  const b = parseInt(hex.slice(5, 7), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

const ICONS: Record<DashIconName, DashIconConfig> = {
  // 总问题：堆叠的工单卡片
  total: {
    color: "#2563eb",
    bg: withAlpha("#2563eb", 0.12),
    paths: (
      <>
        <path
          {...STROKE}
          d="M8.5 7.5h9a1.6 1.6 0 0 1 1.6 1.6v7.3a1.6 1.6 0 0 1-1.6 1.6h-9A1.6 1.6 0 0 1 6.9 16.4V9.1A1.6 1.6 0 0 1 8.5 7.5Z"
        />
        <path {...STROKE} d="M5.2 14.2V5.9A1.6 1.6 0 0 1 6.8 4.3h8" opacity=".55" />
        <path {...STROKE} d="M9.6 11.3h6.2M9.6 14.1h4" opacity=".7" />
      </>
    ),
  },
  // 未完成：时钟（等待处理）
  open: {
    color: "#d97706",
    bg: withAlpha("#d97706", 0.13),
    paths: (
      <>
        <circle {...STROKE} cx="12" cy="12.4" r="6.4" />
        <path {...STROKE} d="M12 9.2v3.4l2.4 1.6" />
      </>
    ),
  },
  // 已完成：勾选圆环
  done: {
    color: "#16a34a",
    bg: withAlpha("#16a34a", 0.13),
    paths: (
      <>
        <circle {...STROKE} cx="12" cy="12" r="6.9" />
        <path {...STROKE} d="m8.9 12.2 2.2 2.2 4-4.4" />
      </>
    ),
  },
  // 未分配：人像 + 问号
  unassigned: {
    color: "#7c3aed",
    bg: withAlpha("#7c3aed", 0.12),
    paths: (
      <>
        <circle {...STROKE} cx="10.2" cy="9" r="3" />
        <path {...STROKE} d="M4.9 18.4c.5-2.9 2.7-4.6 5.3-4.6 1 0 1.9.2 2.7.6" />
        <path
          {...STROKE}
          d="M16.4 14.2c.3-1.2 1.3-1.9 2.4-1.7 1.1.2 1.8 1.1 1.6 2.2-.2 1-1.1 1.4-1.8 1.9-.4.3-.6.7-.6 1.2"
        />
        <circle cx="18" cy="20.4" r="1" fill="currentColor" />
      </>
    ),
  },
  // 状态分布：看板分栏
  status: {
    color: "#0ea5e9",
    bg: withAlpha("#0ea5e9", 0.13),
    paths: (
      <>
        <rect {...STROKE} x="4.4" y="4.6" width="4.4" height="14.8" rx="1.4" />
        <rect {...STROKE} x="12" y="4.6" width="4.4" height="9.4" rx="1.4" />
        <path {...STROKE} d="M19.6 4.6v11" opacity=".6" />
      </>
    ),
  },
  // 优先级分布：旗帜
  priority: {
    color: "#dc2626",
    bg: withAlpha("#dc2626", 0.12),
    paths: (
      <>
        <path {...STROKE} d="M6.4 19.6V4.4" />
        <path {...STROKE} d="M6.4 5.4h9.4l-1.9 3.5 1.9 3.5H6.4" />
      </>
    ),
  },
  // 类型分布：标签
  type: {
    color: "#0f766e",
    bg: withAlpha("#0f766e", 0.12),
    paths: (
      <>
        <path
          {...STROKE}
          d="M11.4 4.6H18a1.6 1.6 0 0 1 1.6 1.6v6.6a1.6 1.6 0 0 1-.47 1.13l-5.2 5.2a1.6 1.6 0 0 1-2.26 0l-6.6-6.6a1.6 1.6 0 0 1 0-2.26l5.2-5.2A1.6 1.6 0 0 1 11.4 4.6Z"
        />
        <circle cx="15.4" cy="8.6" r="1.35" fill="currentColor" />
      </>
    ),
  },
  // 负责人负载：人群
  assignee: {
    color: "#9333ea",
    bg: withAlpha("#9333ea", 0.12),
    paths: (
      <>
        <circle {...STROKE} cx="9.4" cy="8.6" r="2.9" />
        <path {...STROKE} d="M4.4 18.4c.4-2.8 2.5-4.5 5-4.5s4.6 1.7 5 4.5" />
        <path {...STROKE} d="M15.8 6.2a2.8 2.8 0 0 1 .3 5.4" opacity=".65" />
        <path {...STROKE} d="M17.2 14.4c1.5.6 2.5 2 2.8 4" opacity=".65" />
      </>
    ),
  },
  // 趋势：上升折线
  trend: {
    color: "#0891b2",
    bg: withAlpha("#0891b2", 0.12),
    paths: (
      <>
        <path {...STROKE} d="M4.4 17.4h15.2" opacity=".55" />
        <path {...STROKE} d="M5.4 15.2 9.6 10l3.1 2.9 5-5.6" />
        <path {...STROKE} d="M14.9 7.1h3.2v3.1" />
      </>
    ),
  },
  // 迭代：火箭
  sprint: {
    color: "#ea580c",
    bg: withAlpha("#ea580c", 0.12),
    paths: (
      <>
        <path {...STROKE} d="M12.6 4.4c2.9 1.6 4.6 4.4 4.8 8.1l-2.6 3.4H9.8l-2.6-3.4c.2-3.7 1.9-6.5 4.8-8.1Z" />
        <circle {...STROKE} cx="12" cy="10.2" r="1.7" />
        <path
          {...STROKE}
          d="M9.8 16.9c-.4 1.4-.2 2.5.5 3.3 1.1-.6 1.7-1.5 1.7-2.7M14.2 16.9c.4 1.4.2 2.5-.5 3.3-1.1-.6-1.7-1.5-1.7-2.7"
          opacity=".7"
        />
      </>
    ),
  },
  // 完成率：百分号
  completion: {
    color: "#2563eb",
    bg: withAlpha("#2563eb", 0.12),
    paths: (
      <>
        <circle {...STROKE} cx="7.6" cy="8.2" r="2.6" />
        <circle {...STROKE} cx="16.4" cy="15.8" r="2.6" />
        <path {...STROKE} d="M17.8 6.6 6.6 18.2" />
      </>
    ),
  },
};

export interface DashIconProps {
  name: DashIconName;
  /** 图形尺寸（px），默认 18 */
  size?: number;
  /** 外层圆角底色块边长（px），默认 size + 10 */
  boxSize?: number;
  className?: string;
}

/** AP-194: 仪表盘统一图标（圆角柔和底色 + 线性图形）。 */
export function DashIcon({ name, size = 18, boxSize, className }: DashIconProps) {
  const cfg = ICONS[name];
  const box = boxSize ?? size + 10;
  return (
    <span
      className={["dash-icon", `dash-icon--${name}`, className].filter(Boolean).join(" ")}
      style={{ width: box, height: box, background: cfg.bg, color: cfg.color }}
      aria-hidden="true"
      data-dash-icon={name}
    >
      <svg width={size} height={size} viewBox="0 0 24 24" focusable="false" aria-hidden="true">
        {cfg.paths}
      </svg>
    </span>
  );
}

export default DashIcon;
