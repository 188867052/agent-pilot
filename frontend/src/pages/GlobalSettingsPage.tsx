import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { ROLE_LABEL } from "../lib/enums";
import { projectAccentStyle } from "../lib/project-color";
import {
  DEFAULT_STATS_REFRESH_MS,
  MAX_STATS_REFRESH_SECONDS,
  MIN_STATS_REFRESH_SECONDS,
  saveStatsRefreshMs,
  useStatsRefreshMs
} from "../lib/stats-refresh";
import { SiteSwitcher } from "../components/site-switcher";
import GlobalTabs from "../components/global-tabs";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import { DEFAULT_NAV_VISIBILITY, NAV_LINK_GROUPS, saveNavVisibility, useNavVisibility } from "../lib/nav-visibility";
import {
  DEFAULT_RECENT_LIMIT,
  MAX_RECENT_LIMIT,
  MIN_RECENT_LIMIT,
  saveRecentLimit,
  useRecentLimit
} from "../lib/recent-issues";
import {
  DEFAULT_STATUS_CONFIG,
  STATUS_CATEGORIES,
  defaultStatusDisplayName,
  saveStatusConfig,
  useStatusConfig
} from "../lib/status-config";
import ApiPerformanceSettings from "../components/api-performance-settings";
import ApiLogSettings from "../components/api-log-settings";
import ServiceManagementSettings from "../components/service-management-settings";
import McpSettings from "../components/mcp-settings";
import SystemMonitorSettings from "../components/system-monitor-settings";

type SidebarTab = "all" | "logs" | "performance" | "services" | "mcp" | "system";

/** AP-134 / AP-151 追评 / AP-159 / AP-161 / AP-158：左侧目录含「全部设置」「API 日志」「API 响应统计」「服务管理」「MCP」五个独立菜单。 */
const SIDEBAR_ITEMS: { key: SidebarTab; label: string; anchor: string; icon: SidebarTab }[] = [
  { key: "all", label: "全部设置", anchor: "settings-top", icon: "all" },
  { key: "logs", label: "API 日志", anchor: "settings-api-logs", icon: "logs" },
  // AP-159: API 日志下面新增「API 响应统计」菜单，独立展示 API 响应速度统计。
  { key: "performance", label: "API 响应统计", anchor: "settings-api-performance", icon: "performance" },
  // AP-161: 新增独立的「服务管理」菜单，支持服务开关、启动参数、日志与测试服务。
  { key: "services", label: "服务管理", anchor: "settings-services", icon: "services" },
  // AP-158: 新增「MCP」菜单，说明 Agent 通过 MCP 接入 Agent Pilot 的端点、认证与工具。
  { key: "mcp", label: "MCP", anchor: "settings-mcp", icon: "mcp" },
  // AP-214: 系统监控模块，实时查看 CPU / 内存 / 磁盘 / 运行时长 / 数据库状态。
  { key: "system", label: "系统监控", anchor: "settings-system-monitor", icon: "system" }
];

function SidebarIcon({ kind }: { kind: SidebarTab }) {
  if (kind === "system") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2" y="2.5" width="12" height="8" rx="1.2" stroke="currentColor" strokeWidth="1.3" />
        <path d="M5 13.5h6M8 10.5v3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
        <path d="M4.5 6.5h1.5l1-2 1.5 3.5 1-1.5h2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === "mcp") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M5.5 10.5 10.5 5.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M4 8 2.8 9.2a2.4 2.4 0 0 0 3.4 3.4L7.5 11.3" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M12 8 13.2 6.8a2.4 2.4 0 0 0-3.4-3.4L8.5 4.7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  if (kind === "services") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="2" y="2.5" width="12" height="4" rx="1" stroke="currentColor" strokeWidth="1.3" />
        <rect x="2" y="9.5" width="12" height="4" rx="1" stroke="currentColor" strokeWidth="1.3" />
        <circle cx="4.2" cy="4.5" r="0.8" fill="currentColor" />
        <circle cx="4.2" cy="11.5" r="0.8" fill="currentColor" />
      </svg>
    );
  }
  if (kind === "performance") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M2.5 11a5.5 5.5 0 1 1 11 0" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <path d="M8 10.5 11 6.5" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
        <circle cx="8" cy="11" r="1" fill="currentColor" />
      </svg>
    );
  }
  if (kind === "logs") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M3 4h10M3 8h10M3 12h7" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9.5" y="2" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="2" y="9.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
      <rect x="9.5" y="9.5" width="4.5" height="4.5" rx="1" stroke="currentColor" strokeWidth="1.3" />
    </svg>
  );
}

const ANCHOR_BY_GROUP: Record<string, string> = {
  全局导航链接: "settings-nav-global",
  项目导航链接: "settings-nav-project"
};

/** AP-89 / AP-121 / AP-126 / AP-127 / AP-128 / AP-132 / AP-134 / AP-135: 统一系统设置页。 */
export default function GlobalSettingsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const { data: projects, isLoading, error } = useProjects();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState("");
  const [query, setQuery] = useState("");
  const currentNav = useNavVisibility();
  const [navDraft, setNavDraft] = useState(currentNav);
  const currentRefreshMs = useStatsRefreshMs();
  const [refreshSeconds, setRefreshSeconds] = useState(Math.round(currentRefreshMs / 1000));
  // AP-160: 最近访问默认最多显示 5 条，可在系统设置中配置。
  const currentRecentLimit = useRecentLimit();
  const [recentLimit, setRecentLimit] = useState(currentRecentLimit);
  const currentStatus = useStatusConfig();
  const [statusDraft, setStatusDraft] = useState(currentStatus);
  // AP-168: 每个设置菜单都有独立 URL（/settings?tab=logs 等），便于分享与直达。
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const activeTab: SidebarTab = SIDEBAR_ITEMS.some((item) => item.key === rawTab)
    ? (rawTab as SidebarTab)
    : "all";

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

  // AP-144: 取消「保存设置」按钮，导航显隐、刷新间隔与状态配置修改后立即持久化。
  useEffect(() => {
    saveNavVisibility(navDraft);
  }, [navDraft]);
  useEffect(() => {
    const seconds = Math.min(MAX_STATS_REFRESH_SECONDS, Math.max(MIN_STATS_REFRESH_SECONDS, Number(refreshSeconds) || 3));
    saveStatsRefreshMs(seconds * 1000);
  }, [refreshSeconds]);
  useEffect(() => {
    saveStatusConfig(statusDraft);
  }, [statusDraft]);
  // AP-176：刷新间隔 / 最近访问条数存放在后端系统变量表。变量值加载或变化后同步输入框，
  // 用户修改输入框时再显式写回系统变量表，避免页面刚打开时用默认值覆盖服务端已保存的值。
  useEffect(() => {
    setRefreshSeconds(Math.round(currentRefreshMs / 1000));
  }, [currentRefreshMs]);
  useEffect(() => {
    setRecentLimit(currentRecentLimit);
  }, [currentRecentLimit]);

  const resetNav = () => {
    setNavDraft({ ...DEFAULT_NAV_VISIBILITY });
    setRefreshSeconds(Math.round(DEFAULT_STATS_REFRESH_MS / 1000));
    saveStatsRefreshMs(DEFAULT_STATS_REFRESH_MS);
    setRecentLimit(DEFAULT_RECENT_LIMIT);
    saveRecentLimit(DEFAULT_RECENT_LIMIT);
    setStatusDraft({
      labels: { ...DEFAULT_STATUS_CONFIG.labels },
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled }
    });
    setNotice("已恢复默认设置并立即生效");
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
  const systemSettingsVisible = !keyword || "系统设置系统变量表变量状态统计自动刷新间隔秒刷新间隔最近访问最多显示条数数量系统监控CPU内存磁盘运行时长数据库负载网络吞吐线程句柄GC回收请求".includes(keyword);
  const statusSettingsVisible = !keyword || "状态配置Ticket 状态显示名称启用DraftTo DoIn ProgressDoneClosed草稿待办进行中已完成已关闭".includes(keyword)
    || STATUS_CATEGORIES.some((category) =>
      statusDraft.labels[category]?.toLowerCase().includes(keyword));
  const overviewVisible = !keyword || "项目设置总览项目角色自动执行操作".includes(keyword) ||
    visibleProjects.length > 0;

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
                  className={`nav-settings-side-item${activeTab === item.key ? " active" : ""}`}
                  aria-current={activeTab === item.key ? "page" : undefined}
                  onClick={() => {
                    const next = new URLSearchParams(params);
                    if (item.key === "all") next.delete("tab");
                    else next.set("tab", item.key);
                    setParams(next);
                    document.querySelector(".nav-settings-main")?.scrollTo({ top: 0 });
                  }}
                >
                  <SidebarIcon kind={item.icon} />
                  <span>{item.label}</span>
                </button>
              ))}
            </nav>
          </aside>

          <div className="nav-settings-main">
            {activeTab === "logs" ? <ApiLogSettings /> : activeTab === "performance" ? <ApiPerformanceSettings /> : activeTab === "services" ? <ServiceManagementSettings /> : activeTab === "mcp" ? <McpSettings /> : activeTab === "system" ? <SystemMonitorSettings /> : (
              <>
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
              </div>
            </div>

            <section className="page-heading compact nav-settings-heading">
              <div>
                <p className="eyebrow">全局设置</p>
                <h1>全部设置</h1>
                <p className="muted">集中配置 Ticket 状态、状态统计刷新间隔、最近访问显示数量、顶部导航链接与各项目的自动执行开关；「设置」入口始终保留。</p>
              </div>
            </section>

            {isLoading ? <p className="muted">正在加载项目设置…</p> : null}
            {error ? <p className="form-error">{(error as Error).message}</p> : null}
            {notice ? <p className="form-success" role="status">{notice}</p> : null}
            {saveAutoExecute.isError ? <p className="form-error">{(saveAutoExecute.error as Error).message}</p> : null}

            {systemSettingsVisible ? <SystemMonitorSettings /> : null}
            {systemSettingsVisible ? (
              <section className="panel nav-settings-panel" id="settings-system" aria-label="系统设置">
                <h2>系统设置</h2>
                {/* AP-176：两个系统变量统一放进同一张「系统变量表」，不再一个变量一个独立表单块。 */}
                <p className="muted">系统变量统一维护在下表中（存放于后端系统变量表），修改后立即生效；顶部状态统计栏默认每 3 秒刷新，最近访问的 issue 默认最多显示 5 条。</p>
                <div className="table-wrap">
                  <table className="all-issues-table" aria-label="系统变量表">
                    <thead>
                      <tr>
                        <th>变量</th>
                        <th>变量值</th>
                        <th>说明</th>
                      </tr>
                    </thead>
                    <tbody>
                      <tr>
                        <td><strong>状态统计自动刷新间隔（秒）</strong></td>
                        <td>
                          <input
                            id="stats-refresh-seconds"
                            className="nav-settings-variable-value"
                            type="number"
                            min={MIN_STATS_REFRESH_SECONDS}
                            max={MAX_STATS_REFRESH_SECONDS}
                            step={1}
                            aria-label="状态统计自动刷新间隔（秒）"
                            value={refreshSeconds}
                            onChange={(event) => {
                              const next = Number(event.target.value);
                              setRefreshSeconds(next);
                              if (Number.isFinite(next)) saveStatsRefreshMs(next * 1000);
                            }}
                          />
                        </td>
                        <td className="muted">
                          顶部状态统计栏（待办 / 进行中 / 已完成）的自动刷新间隔，取值范围 {MIN_STATS_REFRESH_SECONDS}–{MAX_STATS_REFRESH_SECONDS} 秒，默认 3 秒。
                        </td>
                      </tr>
                      <tr>
                        <td><strong>最近访问最多显示条数</strong></td>
                        <td>
                          <input
                            id="recent-issues-limit"
                            className="nav-settings-variable-value"
                            type="number"
                            min={MIN_RECENT_LIMIT}
                            max={MAX_RECENT_LIMIT}
                            step={1}
                            aria-label="最近访问最多显示条数"
                            value={recentLimit}
                            onChange={(event) => {
                              const next = Number(event.target.value);
                              setRecentLimit(next);
                              saveRecentLimit(next);
                            }}
                          />
                        </td>
                        <td className="muted">
                          顶部「最近访问」下拉列表最多展示的 issue 条数，取值范围 {MIN_RECENT_LIMIT}–{MAX_RECENT_LIMIT} 条，默认 5 条。
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {statusSettingsVisible ? (
              <section className="panel nav-settings-panel" id="settings-status" aria-label="状态配置">
                <h2>状态配置</h2>
                <p className="muted">全局配置 Ticket 状态的下拉显示名称与是否启用，修改后立即生效，issue 状态选择与全局看板同步。</p>
                <div className="table-wrap">
                  <table className="all-issues-table" aria-label="Ticket 状态配置">
                    <thead>
                      <tr>
                        <th>状态</th>
                        <th>显示名称</th>
                        <th>启用</th>
                      </tr>
                    </thead>
                    <tbody>
                      {STATUS_CATEGORIES.map((category) => (
                        <tr key={category}>
                          <td><strong>{defaultStatusDisplayName(category)}</strong></td>
                          <td>
                            <input
                              aria-label={`状态名称：${category}`}
                              value={statusDraft.labels[category] ?? ""}
                              onChange={(event) => setStatusDraft((prev) => ({
                                ...prev,
                                labels: { ...prev.labels, [category]: event.target.value }
                              }))}
                            />
                          </td>
                          <td>
                            <label className="checkbox">
                              <input
                                type="checkbox"
                                aria-label={`启用状态：${category}`}
                                checked={statusDraft.enabled[category] !== false}
                                onChange={(event) => setStatusDraft((prev) => ({
                                  ...prev,
                                  enabled: { ...prev.enabled, [category]: event.target.checked }
                                }))}
                              />
                              <span>{statusDraft.enabled[category] !== false ? "启用" : "隐藏"}</span>
                            </label>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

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

            {overviewVisible ? (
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
                              {/* AP-122 / AP-135: 项目列统一文本 Key 徽章，项目名称链接到项目看板 */}
                              <Link className="settings-project-link" to={`/p/${project.key}/board`}>
                                <span className="project-key accent" style={projectAccentStyle(project.key)}>{project.key}</span>{" "}
                                <span>{project.name}</span>
                              </Link>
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
            ) : null}
              </>
            )}
          </div>
        </div>
      </main>
      <ScrollControls />
    </div>
  );
}
