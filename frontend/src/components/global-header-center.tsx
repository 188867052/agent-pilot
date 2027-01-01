import { NavLink } from "react-router-dom";
import { isNavVisible, SETTINGS_NAV_ITEM, useNavVisibility } from "../lib/nav-visibility";
import AppHeaderCenter from "./app-header-center";
import NavTabIcon from "./nav-tab-icon";

// AP-291：全局视图导航（看板 → 列表 → Backlog → 仪表盘）在所有全局页面显示，与状态统计一起在顶栏中部整组居中，
// 视图导航紧邻状态统计左侧（自然从左到右顺序）；全局 Backlog 页汇总所有项目未排期问题。
const GLOBAL_VIEW_TABS = [
  { to: "/board", label: "看板", key: null, icon: "board" as const },
  { to: "/issues", label: "列表", key: "global:issues", icon: "list" as const },
  { to: "/backlog", label: "Backlog", key: "global:backlog", icon: "backlog" as const },
  { to: "/dashboard", label: "仪表盘", key: "global:dashboard", icon: "dashboard" as const },
  // AP-293: 仪表盘右侧的「设置」入口（齿轮图标），由全局导航链接的「设置」开关控制显隐。
  {
    to: SETTINGS_NAV_ITEM.to,
    label: SETTINGS_NAV_ITEM.label,
    key: SETTINGS_NAV_ITEM.key,
    icon: SETTINGS_NAV_ITEM.icon,
  },
];

export default function GlobalHeaderCenter() {
  const visibility = useNavVisibility();

  return (
    <AppHeaderCenter>
      <nav className="project-tabs global-view-tabs" aria-label="全局视图导航">
        {GLOBAL_VIEW_TABS.filter((tab) => !tab.key || isNavVisible(visibility, tab.key)).map((tab) => (
          <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `tab${isActive ? " active" : ""}`}>
            <NavTabIcon kind={tab.icon} />
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </AppHeaderCenter>
  );
}
