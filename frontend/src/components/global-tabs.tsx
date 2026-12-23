import { NavLink } from "react-router-dom";
import GlobalStatusStats from "./global-status-stats";

const GLOBAL_TABS = [
  { to: "/", label: "项目", end: true },
  { to: "/issues", label: "列表" },
  { to: "/dashboard", label: "仪表盘" },
  { to: "/settings", label: "设置" }
];

/** AP-89: 未选择具体项目时的全局顶部导航，与项目内 Tab 样式保持一致。 */
export default function GlobalTabs() {
  return (
    <nav className="project-tabs global-tabs" aria-label="全局导航">
      {GLOBAL_TABS.map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) => `tab${isActive ? " active" : ""}`}
        >
          {tab.label}
        </NavLink>
      ))}
      {/* AP-94 返工：全局 TODO / In Progress / Done 统计放在「设置」右侧，所有全局页面可见 */}
      <GlobalStatusStats />
    </nav>
  );
}
