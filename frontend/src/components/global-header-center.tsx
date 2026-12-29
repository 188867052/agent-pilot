import { NavLink } from "react-router-dom";
import AppHeaderCenter from "./app-header-center";
import { isNavVisible, useNavVisibility } from "../lib/nav-visibility";

// AP-291：全局视图导航（看板 → 列表 → Backlog → 仪表盘）在所有全局页面显示，与状态统计一起在顶栏中部整组居中，
// 视图导航紧邻状态统计左侧（自然从左到右顺序）；全局 Backlog 页汇总所有项目未排期问题。
const GLOBAL_VIEW_TABS = [
  { to: "/board", label: "看板", key: null },
  { to: "/issues", label: "列表", key: "global:issues" },
  { to: "/backlog", label: "Backlog", key: "global:backlog" },
  { to: "/dashboard", label: "仪表盘", key: "global:dashboard" }
];

export default function GlobalHeaderCenter() {
  const visibility = useNavVisibility();

  return (
    <AppHeaderCenter>
      <nav className="project-tabs global-view-tabs" aria-label="全局视图导航">
        {GLOBAL_VIEW_TABS.filter((tab) => !tab.key || isNavVisible(visibility, tab.key)).map((tab) => (
          <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `tab${isActive ? " active" : ""}`}>
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </AppHeaderCenter>
  );
}
