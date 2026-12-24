import { useEffect, useRef, useState } from "react";
import { Link, NavLink, useLocation } from "react-router-dom";
import GlobalStatusStats from "./global-status-stats";
import { isNavVisible, useNavVisibility } from "../lib/nav-visibility";

const GLOBAL_TABS = [
  { to: "/", label: "项目", end: true, key: "global:projects" },
  { to: "/issues", label: "列表", key: "global:issues" },
  { to: "/dashboard", label: "仪表盘", key: "global:dashboard" }
];

/** AP-89: 未选择具体项目时的全局顶部导航，与项目内 Tab 样式保持一致。
 *  AP-117: 「设置」改为二级菜单，仅提供【导航设置】一项；链接显示/隐藏由导航设置控制。 */
export default function GlobalTabs() {
  const visibility = useNavVisibility();
  const location = useLocation();
  const settingsActive = location.pathname.startsWith("/settings");
  const [menuOpen, setMenuOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onDown = (event: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") setMenuOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("mousedown", onDown);
      document.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  return (
    <nav className="project-tabs global-tabs" aria-label="全局导航">
      {GLOBAL_TABS.filter((tab) => isNavVisible(visibility, tab.key)).map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) => `tab${isActive ? " active" : ""}`}
        >
          {tab.label}
        </NavLink>
      ))}
      <div className="settings-menu-wrap" ref={wrapRef}>
        <button
          type="button"
          className={`tab settings-menu-trigger${menuOpen || settingsActive ? " active" : ""}`}
          aria-haspopup="menu"
          aria-expanded={menuOpen}
          onClick={() => setMenuOpen((current) => !current)}
        >
          设置
        </button>
        {menuOpen ? (
          <div className="settings-menu" role="menu" aria-label="设置菜单">
            <Link role="menuitem" to="/settings/navigation" onClick={() => setMenuOpen(false)}>导航设置</Link>
          </div>
        ) : null}
      </div>
      {/* AP-94 返工：全局 TODO / In Progress / Done 统计放在「设置」右侧，所有全局页面可见 */}
      {isNavVisible(visibility, "global:stats") ? <GlobalStatusStats /> : null}
    </nav>
  );
}
