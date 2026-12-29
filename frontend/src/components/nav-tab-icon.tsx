import type { ReactNode } from "react";

export type NavTabIconKind = "board" | "list" | "backlog" | "dashboard" | "settings";

/**
 * AP-293：顶部视图导航（看板 / 列表 / Backlog / 仪表盘 / 设置）统一小图标。
 * 统一 14px 线性图标，颜色跟随 .tab 的 currentColor。
 */
export default function NavTabIcon({ kind }: { kind: NavTabIconKind }) {
  let body: ReactNode;
  if (kind === "board") {
    body = (
      <>
        <rect x="1.8" y="2.6" width="3.4" height="10.8" rx="0.9" />
        <rect x="6.3" y="2.6" width="3.4" height="7.2" rx="0.9" />
        <rect x="10.8" y="2.6" width="3.4" height="9.2" rx="0.9" />
      </>
    );
  } else if (kind === "list") {
    body = (
      <>
        <path d="M5.6 4h8.2M5.6 8h8.2M5.6 12h8.2" />
        <circle cx="2.6" cy="4" r="0.9" fill="currentColor" stroke="none" />
        <circle cx="2.6" cy="8" r="0.9" fill="currentColor" stroke="none" />
        <circle cx="2.6" cy="12" r="0.9" fill="currentColor" stroke="none" />
      </>
    );
  } else if (kind === "backlog") {
    body = (
      <>
        <path d="M2.4 5.2 8 2.4l5.6 2.8L8 8 2.4 5.2Z" />
        <path d="m2.4 8.2 5.6 2.8 5.6-2.8" />
        <path d="m2.4 11.2 5.6 2.8 5.6-2.8" />
      </>
    );
  } else if (kind === "dashboard") {
    body = (
      <>
        <path d="M2.2 11.6a5.8 5.8 0 1 1 11.6 0" />
        <path d="M8 11.2 10.8 7" />
        <circle cx="8" cy="11.4" r="1" fill="currentColor" stroke="none" />
      </>
    );
  } else {
    body = (
      <>
        <circle cx="8" cy="8" r="2.2" />
        <path d="M8 1.9v1.7M8 12.4v1.7M1.9 8h1.7M12.4 8h1.7M3.7 3.7l1.2 1.2M11.1 11.1l1.2 1.2M12.3 3.7l-1.2 1.2M4.9 11.1l-1.2 1.2" />
      </>
    );
  }
  return (
    <svg
      className="tab-icon"
      width="14"
      height="14"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.4"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {body}
    </svg>
  );
}
