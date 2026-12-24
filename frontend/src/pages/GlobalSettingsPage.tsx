import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { ROLE_LABEL } from "../lib/enums";
import { projectAccentStyle } from "../lib/project-color";
import { ApKeyBadge } from "../components/robot-icon";
import { SiteSwitcher } from "../components/site-switcher";
import GlobalTabs from "../components/global-tabs";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import { DEFAULT_NAV_VISIBILITY, NAV_LINK_GROUPS, saveNavVisibility, useNavVisibility } from "../lib/nav-visibility";

type SidebarKey = "all" | "global" | "project" | "overview";

const SIDEBAR_ITEMS: { key: SidebarKey; label: string; anchor: string; icon: "all" | "global" | "project" | "overview" }[] = [
  { key: "all", label: "全部设置", anchor: "settings-top", icon: "all" },
  { key: "global", label: "全局导航链接", anchor: "settings-nav-global", icon: "global" },
  { key: "project", label: "项目导航链接", anchor: "settings-nav-project", icon: "project" },
  { key: "overview", label: "项目设置总览", anchor: "settings-overview", icon: "overview" }
];

function SidebarIcon({ kind }: { kind: "all" | "global" | "project" | "overview" }) {
  if (kind === "all") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2" y="2" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
        <rect x="9.5" y="2" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
        <rect x="2" y="9.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
        <rect x="9.5" y="9.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      </svg>
    );
  }
  if (kind === "global") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <circle cx="8" cy="8" r="5.8" stroke="currentColor" strokeWidth="1.3" />
        <path d="M2.4 8h11.2M8 2.2c1.6 1.6 2.3 3.6 2.3 5.8S9.6 12.2 8 13.8C6.4 12.2 5.7 10.2 5.7 8S6.4 3.8 8 2.2Z" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  if (kind === "project") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2.2" y="2.5" width="11.6" height="11" rx="1.8" stroke="currentColor" strokeWidth="1.3" />
        <path d="M2.2 6h11.6M6 6v7.5" stroke="currentColor" strokeWidth="1.2" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <path d="M3 3.2h10v9.6H3zM5.4 6h5.2M5.4 8.5h5.2M5.4 11h3.4" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round" />
    </svg>
  );
}

const ANCHOR_BY_GROUP: Record<string, string> = {
  全局导航链接: "settings-nav-global",
  项目导航链接: "settings-nav-project"
};

/** AP-89 / AP-121 / AP-126 / AP-127 / AP-128: 统一设置页，左侧设置目录，右侧包含导航链接与项目设置总览。 */
export default function GlobalSettingsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const { data: projects, isLoading, error } = useProjects();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState("");
  const [active, setActive] = useState<SidebarKey>("all");
  const [query, setQuery] = useState("");
  const currentNav = useNavVisibility();
  const [navDraft, setNavDraft] = useState(currentNav);

  useEffect(() => {
    if (!projects) return;
    setDrafts((current) => {
      const next: Record<string, boolean> = {};
      projects.forEach((project) => {
        next[project.key] = current[project.key] ?? (project.autoMergeAndDeploy ?? true);
      });
      return next;
    });
  }, [projects]);

  const saveNav = () => {
    saveNavVisibility(navDraft);
    setNotice("导航设置已保存并立即生效");
  };

  const resetNav = () => {
    setNavDraft({ ...DEFAULT_NAV_VISIBILITY });
    setNotice("已恢复默认显示，点击「保存设置」生效");
  };

  const saveAutoExecute = useMutation({
    mutationFn: (projectKey: string) => {
      const project = (projects ?? []).find((item) => item.key === projectKey);
      if (!project) throw new Error("项目不存在");
      return apiRequest(`/projects/${projectKey}`, {
        method: "PUT",
        body: JSON.stringify({
          name: project.name,
          description: project.description || null,
          leadUserId: project.lead?.id ?? null,
          autoMergeAndDeploy: drafts[projectKey] ?? true
        })
      });
    },
    onSuccess: (_data, projectKey) => {
      setNotice(`${projectKey} 自动执行设置已保存`);
      queryClient.invalidateQueries({ queryKey: projectQueryKey(projectKey) });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    }
  });

  const isDirty = (projectKey: string, current: boolean) =>
    drafts[projectKey] !== undefined && drafts[projectKey] !== current;

  const keyword = query.trim().toLowerCase();
  const visibleNavGroups = useMemo(() => NAV_LINK_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) =>
      !keyword || group.title.toLowerCase().includes(keyword) || item.label.toLowerCase().includes(keyword)
    )
  })).filter((group) => group.items.length > 0), [keyword]);
  const visibleProjects = useMemo(() => (projects ?? []).filter((project) =>
    !keyword || project.key.toLowerCase().includes(keyword) || project.name.toLowerCase().includes(keyword)
  ), [projects, keyword]);

  const selectSidebar = (item: (typeof SIDEBAR_ITEMS)[number]) => {
    setActive(item.key);
    const target = document.getElementById(item.anchor);
    if (item.key !== "all" && target) target.scrollIntoView({ behavior: "smooth", block: "start" });
    else window.scrollTo({ top: 0, behavior: "smooth" });
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          <GlobalTabs />
        </div>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell nav-settings-shell" id="settings-top">
        <div className="nav-settings-layout">
          <aside className="nav-settings-sidebar" aria-label="设置目录">
            <div className="nav-settings-sidebar-heading">设置</div>
            <nav className="nav-settings-side-nav" aria-label="设置分类">
              {SIDEBAR_ITEMS.map((item) => (
                <button
                  type="button"
                  key={item.key}
                  className={`nav-settings-side-item${active === item.key ? " active" : ""}`}
                  aria-current={active === item.key ? "page" : undefined}
                  onClick={() => selectSidebar(item)}
                >
                  <SidebarIcon kind={item.icon} />
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>

          <div className="nav-settings-main">
            <div className="nav-settings-toolbar">
              <input
                type="search"
                className="nav-settings-search"
                placeholder="搜索设置"
                aria-label="搜索设置"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
              <div className="heading-actions">
                <button type="button" className="button ghost small" onClick={resetNav}>恢复默认</button>
                <button type="button" className="button primary small" onClick={saveNav}>保存设置</button>
              </div>
            </div>

            <section className="page-heading compact nav-settings-heading">
              <div>
                <p className="eyebrow">全局设置</p>
                <h1>设置</h1>
                <p className="muted">选择要在顶部导航中显示或隐藏的链接，以及各项目的自动执行开关；「设置」入口始终保留。</p>
              </div>
            </section>

            {isLoading ? <p className="muted">正在加载项目设置…</p> : null}
            {error ? <p className="form-error">{(error as Error).message}</p> : null}
            {notice ? <p className="form-success" role="status">{notice}</p> : null}
            {saveAutoExecute.isError ? <p className="form-error">{(saveAutoExecute.error as Error).message}</p> : null}

            {visibleNavGroups.map((group) => (
              <section
                className="panel nav-settings-panel"
                key={group.title}
                id={ANCHOR_BY_GROUP[group.title]}
                aria-label={group.title}
              >
                <h2>{group.title}</h2>
                <div className="nav-settings-list">
                  {group.items.map((item) => (
                    <label className="checkbox" key={item.key}>
                      <input
                        type="checkbox"
                        aria-label={`${group.title}：显示${item.label}`}
                        checked={navDraft[item.key] !== false}
                        onChange={(event) => setNavDraft((prev) => ({ ...prev, [item.key]: event.target.checked }))}
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            ))}

            <section className="panel nav-settings-panel" id="settings-overview" aria-label="项目设置总览">
              <h2>项目设置总览</h2>
              <div className="table-wrap">
                <table className="all-issues-table" aria-label="全局项目设置">
                  <thead>
                    <tr>
                      <th>项目</th>
                      <th>角色</th>
                      <th>自动执行</th>
                      <th>操作</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleProjects.map((project) => {
                      const current = project.autoMergeAndDeploy ?? true;
                      const isAdmin = project.myRole === "Admin";
                      const checked = drafts[project.key] ?? current;
                      const dirty = isDirty(project.key, current);
                      return (
                        <tr key={project.id}>
                          <td>
                            <ApKeyBadge projectKey={project.key} accentStyle={projectAccentStyle(project.key)} />{" "}
                            <span>{project.name}</span>
                          </td>
                          <td>{ROLE_LABEL[project.myRole]}</td>
                          <td>
                            <label className="checkbox">
                              <input
                                type="checkbox"
                                aria-label={`${project.key} 自动执行`}
                                checked={checked}
                                disabled={!isAdmin || saveAutoExecute.isPending}
                                onChange={(event) => setDrafts((prev) => ({ ...prev, [project.key]: event.target.checked }))}
                              />
                              <span>{checked ? "自动 merge 代码并部署" : "仅分支不自动部署"}</span>
                            </label>
                          </td>
                          <td>
                            <div className="heading-actions">
                              {isAdmin && dirty ? (
                                <button
                                  type="button"
                                  className="button primary small"
                                  disabled={saveAutoExecute.isPending}
                                  onClick={() => saveAutoExecute.mutate(project.key)}
                                >
                                  保存
                                </button>
                              ) : null}
                              <Link className="button ghost small" to={`/p/${project.key}/settings`}>项目设置</Link>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          </div>
        </div>
      </main>
      <ScrollControls />
    </div>
  );
}
