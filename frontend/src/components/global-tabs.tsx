import { NavLink, useLocation } from "react-router-dom";
import GlobalStatusStats from "./global-status-stats";
import RecentIssuesMenu from "./recent-issues-menu";
import { isNavVisible, useNavVisibility } from "../lib/nav-visibility";

// AP-129 追评：全局 Tab 顺序与项目页 /p/AP/board 一致（看板 → 列表 → [Backlog] → 仪表盘 → 设置）；
// Backlog 属于项目内迭代视图，全局无对应页面，故保留「项目」首页入口并按共享 Tab 顺序排列。
const GLOBAL_TABS = [
  { to: "/", label: "项目", end: true, key: "global:projects" },
  // AP-129: 全部项目看板入口
  { to: "/board", label: "看板", key: null },
  { to: "/issues", label: "列表", key: "global:issues" },
  { to: "/dashboard", label: "仪表盘", key: "global:dashboard" },
  { to: "/settings", label: "设置", key: null }
];

/** AP-89: 未选择具体项目时的全局顶部导航，与项目内 Tab 样式保持一致。
 *  AP-117 / AP-121: 「设置」去掉二级菜单，改为与其他 Tab 同款的直达入口。 */
export default function GlobalTabs() {
  const visibility = useNavVisibility();
  const location = useLocation();
  const settingsActive = location.pathname.startsWith("/settings");

  return (
    <nav className="project-tabs global-tabs" aria-label="全局导航">
      {GLOBAL_TABS.filter((tab) => !tab.key || isNavVisible(visibility, tab.key)).map((tab) => (
        <NavLink
          key={tab.to}
          to={tab.to}
          end={tab.end}
          className={({ isActive }) => `tab${isActive || (tab.label === "设置" && settingsActive) ? " active" : ""}`}
        >
          {tab.label}
        </NavLink>
      ))}
      {/* AP-153 追评：最近访问 issue 悬停下拉放在顶部导航栏「设置」右侧；AP-180：可在导航设置中隐藏 */}
      {isNavVisible(visibility, "global:recent") ? <RecentIssuesMenu /> : null}
      {/* AP-94 返工：全局 TODO / In Progress / Done 统计放在「设置」右侧，所有全局页面可见 */}
      {isNavVisible(visibility, "global:stats") ? <GlobalStatusStats /> : null}
    </nav>
  );
}
