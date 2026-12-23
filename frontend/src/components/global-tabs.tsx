import { NavLink } from "react-router-dom";

/** AP-89: 未选择具体项目时的全局顶部导航，与项目内 Tab 样式保持一致。 */
export default function GlobalTabs() {
  return (
    <nav className="project-tabs global-tabs" aria-label="全局导航">
      <NavLink
        to="/"
        end
        className={({ isActive }) => `tab${isActive ? " active" : ""}`}
      >
        项目
      </NavLink>
      <NavLink
        to="/issues"
        className={({ isActive }) => `tab${isActive ? " active" : ""}`}
      >
        列表
      </NavLink>
    </nav>
  );
}
