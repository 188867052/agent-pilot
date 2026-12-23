import { useEffect, useRef, useState } from "react";
import { NavLink, useLocation } from "react-router-dom";
import GlobalStatusStats from "./global-status-stats";

const GLOBAL_TABS = [
  { to: "/", label: "项目", end: true },
  { to: "/issues", label: "列表" },
  { to: "/dashboard", label: "仪表盘" },
  { to: "/settings", label: "设置" }
];

/** AP-89: 全局顶部导航；AP-104: 「APP」悬停/点击展开二级菜单，收纳全部全局链接。 */
export default function GlobalTabs() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const location = useLocation();

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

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

  return (
    <nav className="project-tabs global-tabs" aria-label="全局导航">
      <div
        className="app-menu"
        ref={rootRef}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
      >
        <button
          type="button"
          className={`tab app-menu-trigger${open ? " open" : ""}`}
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          APP
          <svg width="10" height="10" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
        {open ? (
          <div className="app-menu-dropdown" role="menu">
            {GLOBAL_TABS.map((tab) => (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.end}
                role="menuitem"
                className={({ isActive }) => `tab app-menu-item${isActive ? " active" : ""}`}
                onClick={() => setOpen(false)}
              >
                {tab.label}
              </NavLink>
            ))}
          </div>
        ) : null}
      </div>
      {/* AP-94 返工：全局 TODO / In Progress / Done 统计放在「APP」右侧，所有全局页面可见 */}
      <GlobalStatusStats />
    </nav>
  );
}
