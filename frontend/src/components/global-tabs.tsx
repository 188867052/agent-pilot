import { NavLink } from "react-router-dom";
import GlobalStatusStats from "./global-status-stats";
import { isNavVisible, useNavVisibility } from "../lib/nav-visibility";

// AP-129 追评：全局 Tab 顺序与项目页 /AP/board 一致（看板 → 列表 → [Backlog] → 仪表盘 → 设置）；
// Backlog 属于项目内迭代视图，全局无对应页面，故保留「项目」首页入口并按共享 Tab 顺序排列。
// AP-276：顶部「设置」入口去掉，系统设置改由右上角三点菜单进入。
// AP-289：视图导航（看板 → 列表 → 仪表盘）靠近顶部状态统计，从右往左排列。
const GLOBAL_PRIMARY_TABS = [
  { to: "/", label: "项目", end: true, key: "global:projects" }
];
const GLOBAL_VIEW_TABS = [
  { to: "/board", label: "看板", key: null },
  { to: "/issues", label: "列表", key: "global:issues" },
  { to: "/dashboard", label: "仪表盘", key: "global:dashboard" }
];

/** AP-89: 未选择具体项目时的全局顶部导航，与项目内 Tab 样式保持一致。
 *  AP-117 / AP-121: 「设置」去掉二级菜单，改为与其他 Tab 同款的直达入口；AP-276 起该入口移入右上角三点菜单。 */
export default function GlobalTabs() {
  const visibility = useNavVisibility();

  return (
    <>
      <nav className="project-tabs global-tabs" aria-label="全局导航">
        {GLOBAL_PRIMARY_TABS.filter((tab) => !tab.key || isNavVisible(visibility, tab.key)).map((tab) => (
          <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `tab${isActive ? " active" : ""}`}>
            {tab.label}
          </NavLink>
        ))}
      </nav>
      {/* AP-225: 去掉顶部导航「最近访问」入口。 */}
      {/* AP-94 返工：全局 TODO / In Progress / Done 统计放在「设置」右侧，所有全局页面可见 */}
      {isNavVisible(visibility, "global:stats") ? <GlobalStatusStats /> : null}
      <nav className="project-tabs global-view-tabs" aria-label="全局视图导航">
        {GLOBAL_VIEW_TABS.filter((tab) => !tab.key || isNavVisible(visibility, tab.key)).map((tab) => (
          <NavLink key={tab.to} to={tab.to} className={({ isActive }) => `tab${isActive ? " active" : ""}`}>
            {tab.label}
          </NavLink>
        ))}
      </nav>
    </>
  );
}
