import { Link, NavLink, Outlet, useParams } from "react-router-dom";
import { SiteSwitcher } from "./components/site-switcher";
import { useAuth } from "./app-context";
import { useProject } from "./hooks/use-project-data";
import { ROLE_LABEL } from "./lib/enums";
import UserBadge from "./components/user-badge";
import { projectAccentStyle } from "./lib/project-color";
import ScrollControls from "./components/scroll-controls";

const NAV_ITEMS = [
  { to: "board", label: "看板" },
  { to: "list", label: "列表" },
  { to: "backlog", label: "Backlog" },
  { to: "dashboard", label: "仪表盘" },
  { to: "members", label: "成员" },
  { to: "settings", label: "设置" }
];

export default function ProjectLayout() {
  const { projectKey = "" } = useParams();
  const { user, accountEmail, signOut } = useAuth();
  const { data: project, isLoading, error } = useProject(projectKey);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          <span className="crumb-divider">/</span>
          <span className="project-crumb">
            <span className="project-key accent" style={projectAccentStyle(projectKey)}>{projectKey}</span>
            <span className="project-name">{project?.name ?? "加载中…"}</span>
          </span>
          {project ? <span className={`role-chip role-${project.myRole.toLowerCase()}`}>{ROLE_LABEL[project.myRole]}</span> : null}
          <Link to="/issues" className="all-issues-link" title="查看所有项目的 issue 列表">
            全部项目 issue
          </Link>
        </div>

        <nav className="project-tabs">
          {NAV_ITEMS.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              className={({ isActive }) => `tab${isActive ? " active" : ""}`}
            >
              {item.label}
            </NavLink>
          ))}
        </nav>

        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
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
