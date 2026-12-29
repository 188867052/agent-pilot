import { Link, NavLink, Outlet, useParams } from "react-router-dom";
// AP-93: 项目页顶部移除「全部项目 issue」按钮与链接，统一从首页全局 Tab 进入全局视图。
import { SiteSwitcher } from "./components/site-switcher";
import { useAuth } from "./app-context";
import { useProject } from "./hooks/use-project-data";
import UserBadge from "./components/user-badge";
import { projectAccentStyle } from "./lib/project-color";
import ScrollControls from "./components/scroll-controls";
import AppHeaderCenter from "./components/app-header-center";
import NavTabIcon from "./components/nav-tab-icon";
import { isNavVisible, PROJECT_NAV_ITEMS, SETTINGS_NAV_ITEM, useNavVisibility } from "./lib/nav-visibility";

export default function ProjectLayout() {
  const { projectKey = "" } = useParams();
  const { user, accountEmail, signOut } = useAuth();
  const visibility = useNavVisibility();
  const { isLoading, error } = useProject(projectKey);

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

        {/* AP-291: 视图导航（看板 → 列表 → Backlog → 仪表盘）在所有页面显示，紧邻状态统计左侧，整组屏幕居中。 */}
        <AppHeaderCenter>
          <nav className="project-tabs project-view-tabs" aria-label="项目导航">
            {/* AP-231: 「设置」「关于」已收进右上角三点菜单，导航栏只保留项目核心视图。 */}
            {PROJECT_NAV_ITEMS.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                className={({ isActive }) => `tab${isActive ? " active" : ""}`}
              >
                <NavTabIcon kind={item.icon} />
                {item.label}
              </NavLink>
            ))}
            {/* AP-293: 仪表盘右侧的「设置」入口（齿轮图标），由全局导航链接的「设置」开关控制显隐。 */}
            {isNavVisible(visibility, SETTINGS_NAV_ITEM.key) ? (
              <NavLink
                to={SETTINGS_NAV_ITEM.to}
                className={({ isActive }) => `tab${isActive ? " active" : ""}`}
              >
                <NavTabIcon kind={SETTINGS_NAV_ITEM.icon} />
                {SETTINGS_NAV_ITEM.label}
              </NavLink>
            ) : null}
          </nav>
        </AppHeaderCenter>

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
