import { Link, NavLink, Outlet, useParams } from "react-router-dom";
// AP-93: 项目页顶部移除「全部项目 issue」按钮与链接，统一从首页全局 Tab 进入全局视图。
import { SiteSwitcher } from "./components/site-switcher";
import { useAuth } from "./app-context";
import { useProject } from "./hooks/use-project-data";
import UserBadge from "./components/user-badge";
import { projectAccentStyle } from "./lib/project-color";
import ScrollControls from "./components/scroll-controls";
import GlobalStatusStats from "./components/global-status-stats";
import { isNavVisible, PROJECT_NAV_ITEMS, useNavVisibility } from "./lib/nav-visibility";

export default function ProjectLayout() {
  const { projectKey = "" } = useParams();
  const { user, accountEmail, signOut } = useAuth();
  const { isLoading, error } = useProject(projectKey);
  const visibility = useNavVisibility();

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          <span className="crumb-divider">/</span>
          <span className="project-crumb">
            {/* AP-122: 项目页顶部面包屑徽章改为与首页项目卡片一致的 Key 文本徽章 */}
            {/* AP-210: 导航栏不再显示项目名称文字，仅保留项目 Key 徽章 icon */}
            <span className="project-key accent" style={projectAccentStyle(projectKey)}>{projectKey}</span>
          </span>
          {/* AP-184: 顶部面包屑旁不再显示角色徽标（管理员/成员/只读） */}
        </div>

        {/* AP-289: 看板 → 列表 → Backlog → 仪表盘靠近居中的状态统计，从右往左排列。 */}
        <nav className="project-tabs project-view-tabs">
          {/* AP-231: 「设置」「关于」已收进右上角三点菜单，导航栏只保留项目核心视图。 */}
          {PROJECT_NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `tab${isActive ? " active" : ""}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        {/* AP-190: 项目页状态统计改为独立居中胶囊，导航胶囊内只保留靠左的 Tab（与首页一致） */}
        {isNavVisible(visibility, "global:stats") ? <GlobalStatusStats /> : null}

        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} projectKey={projectKey} />
      </header>

      {isLoading ? (
        <div className="page-shell route-loading">正在加载项目…</div>
      ) : error ? (
        <div className="page-shell empty-state">
          <h2>无法打开项目 {projectKey}</h2>
          <p className="muted">{(error as Error).message}</p>
          <Link className="button primary" to="/">
            返回项目列表
          </Link>
        </div>
      ) : (
        <main className="page-shell">
          <Outlet />
        </main>
      )}
      <ScrollControls />
    </div>
  );
}
