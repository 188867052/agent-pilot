import { NavLink } from "react-router-dom";
import { isNavVisible, useNavVisibility } from "../lib/nav-visibility";

// AP-129 追评：全局 Tab 顺序与项目页 /AP/board 一致（看板 → 列表 → [Backlog] → 仪表盘 → 设置）；
// Backlog 属于项目内迭代视图，全局无对应页面，故保留「项目」首页入口并按共享 Tab 顺序排列。
// AP-276：顶部「设置」入口去掉，系统设置改由右上角三点菜单进入。
const GLOBAL_PRIMARY_TABS = [
  { to: "/", label: "项目", end: true, key: "global:projects" }
];

/** AP-89: 未选择具体项目时的全局顶部导航，与项目内 Tab 样式保持一致。
 *  AP-117 / AP-121: 「设置」去掉二级菜单，改为与其他 Tab 同款的直达入口；AP-276 起该入口移入右上角三点菜单。
 *  AP-291: 视图导航（看板/列表/仪表盘）+ 状态统计移出本组件，改由 GlobalHeaderCenter 统一渲染在顶栏中部居中分组。 */
export default function GlobalTabs() {
  const visibility = useNavVisibility();

  return (
    <nav className="project-tabs global-tabs" aria-label="全局导航">
      {GLOBAL_PRIMARY_TABS.filter((tab) => !tab.key || isNavVisible(visibility, tab.key)).map((tab) => (
        <NavLink key={tab.to} to={tab.to} end={tab.end} className={({ isActive }) => `tab${isActive ? " active" : ""}`}>
          {tab.label}
        </NavLink>
      ))}
    </nav>
  );
}
