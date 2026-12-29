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
import GlobalHeaderCenter from "../components/global-header-center";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import { DEFAULT_NAV_VISIBILITY, NAV_LINK_GROUPS, saveNavVisibility, useNavVisibility } from "../lib/nav-visibility";
import {
  DEFAULT_STATUS_CONFIG,
  STAT_CATEGORIES,
  STATUS_CATEGORIES,
  STATUS_COLUMN_NAMES,
  saveStatusConfig,
  useStatusConfig
} from "../lib/status-config";
import {
  DEFAULT_QUICK_LINKS,
  normalizeQuickLinks,
  saveQuickLinks,
  useQuickLinks,
  type QuickLink
} from "../lib/quick-links";
import ApiPerformanceSettings from "../components/api-performance-settings";
import ApiLogSettings from "../components/api-log-settings";
import ServiceManagementSettings from "../components/service-management-settings";
import McpSettings, { McpCallLogs } from "../components/mcp-settings";
import SystemMonitorSettings from "../components/system-monitor-settings";
import ReleaseLogSettings from "../components/release-log-settings";
import AgentActivityLogSettings from "../components/agent-activity-log-settings";
import AgentManagementSettings from "../components/agent-management-settings";

type SettingsTab = "display" | "status" | "projects" | "logs" | "performance" | "services" | "mcp" | "mcpLogs" | "releases" | "agents" | "agentManage" | "system";
type SidebarIconKind = "display" | "status" | "projects" | "logs" | "performance" | "services" | "mcp" | "release" | "agent" | "system";

interface SettingsTabItem {
  key: SettingsTab;
  label: string;
  icon: SidebarIconKind;
}

interface SettingsTabGroup {
  key: string;
  label: string;
  icon: SidebarIconKind;
  tabs: SettingsTabItem[];
}

/**
 * AP-276：左侧「设置」目录保留，但同一需求的页面不再各占一个目录项，改为合并目录项 + 内容区顶部 Tab 切换：
 * 「显示设置」= 显示设置 / 状态设置，「MCP」= MCP 服务 / MCP 调用日志，「Agent 管理」= Agent 管理 / Agent 处理日志；
 * 其余目录项各自单页。URL 仍为 /settings?tab=xxx（原有 tab 参数全部兼容）。
 */
const SETTINGS_MENU: SettingsTabGroup[] = [
  {
    key: "display",
    label: "显示设置",
    icon: "display",
    tabs: [
      { key: "display", label: "显示设置", icon: "display" },
      { key: "status", label: "状态设置", icon: "status" }
    ]
  },
  { key: "projects", label: "项目设置", icon: "projects", tabs: [{ key: "projects", label: "项目设置", icon: "projects" }] },
  // AP-159: 「API 日志」与「API 响应统计」分别独立展示接口日志与响应速度统计。
  { key: "logs", label: "API 日志", icon: "logs", tabs: [{ key: "logs", label: "API 日志", icon: "logs" }] },
  { key: "performance", label: "API 响应统计", icon: "performance", tabs: [{ key: "performance", label: "API 响应统计", icon: "performance" }] },
  // AP-161: 独立的「服务管理」入口，支持定时任务开关、小时数与手动触发。
  { key: "services", label: "服务管理", icon: "services", tabs: [{ key: "services", label: "服务管理", icon: "services" }] },
  // AP-158 / AP-272: 「MCP」目录项内分 Tab：MCP 服务说明与 MCP 调用日志。
  {
    key: "mcp",
    label: "MCP",
    icon: "mcp",
    tabs: [
      { key: "mcp", label: "MCP 服务", icon: "mcp" },
      { key: "mcpLogs", label: "MCP 调用日志", icon: "logs" }
    ]
  },
  // AP-219: 「Release 日志」展示各项目发布包大小与发布起止时间（可搜索、可排序）。
  { key: "releases", label: "Release 日志", icon: "release", tabs: [{ key: "releases", label: "Release 日志", icon: "release" }] },
  // AP-211 / AP-220: 「Agent 管理」目录项内分 Tab：Agent 管理与 Agent 处理日志。
  {
    key: "agents",
    label: "Agent 管理",
    icon: "agent",
    tabs: [
      { key: "agentManage", label: "Agent 管理", icon: "agent" },
      { key: "agents", label: "Agent 处理日志", icon: "agent" }
    ]
  },
  // AP-214: 系统监控模块，实时查看 CPU / 内存 / 磁盘 / 运行时长 / 数据库状态。
  { key: "system", label: "系统监控", icon: "system", tabs: [{ key: "system", label: "系统监控", icon: "system" }] }
];

const SETTINGS_TAB_KEYS = SETTINGS_MENU.flatMap((group) => group.tabs.map((tab) => tab.key));

function SidebarIcon({ kind }: { kind: SidebarIconKind }) {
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
  if (kind === "release") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <path d="M8 2.2 13.2 4.8v6.4L8 13.8 2.8 11.2V4.8L8 2.2Z" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
        <path d="M2.8 4.8 8 7.4l5.2-2.6M8 7.4v6.4" stroke="currentColor" strokeWidth="1.3" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === "agent") {
    return (
      <svg width="16" height="16" viewBox="0 0 16 16" fill="none" aria-hidden="true">
        <rect x="3" y="5" width="10" height="8" rx="2" stroke="currentColor" strokeWidth="1.3" />
        <path d="M8 2.2V5M6 8.2h.01M10 8.2h.01M5.5 11h5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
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
  const currentStatus = useStatusConfig();
  const [statusDraft, setStatusDraft] = useState(currentStatus);
  const currentQuickLinks = useQuickLinks();
  const [quickLinksDraft, setQuickLinksDraft] = useState<QuickLink[]>(currentQuickLinks);
  // AP-168: 每个设置菜单都有独立 URL（/settings?tab=logs 等），便于分享与直达。
  const [params, setParams] = useSearchParams();
  const rawTab = params.get("tab");
  const activeTab: SettingsTab = SETTINGS_TAB_KEYS.includes(rawTab as SettingsTab)
    ? (rawTab as SettingsTab)
    : "display";
  const activeGroup = SETTINGS_MENU.find((group) => group.tabs.some((tab) => tab.key === activeTab)) ?? SETTINGS_MENU[0];
  const selectTab = (key: SettingsTab) => {
    const next = new URLSearchParams(params);
    if (key === "display") next.delete("tab");
    else next.set("tab", key);
    setParams(next);
    document.querySelector(".nav-settings-main")?.scrollTo({ top: 0 });
  };
  const settingsTabTitle = activeTab === "status" ? "状态设置" : activeTab === "projects" ? "项目设置" : "显示设置";
  const settingsTabDescription = activeTab === "status"
    ? "全局配置 Ticket 状态的下拉显示名称与是否启用，修改后立即生效。"
    : activeTab === "projects"
      ? "查看各项目角色与自动执行开关，管理员可直接调整并保存。"
      : "集中配置顶部导航链接、其他站点快捷链接的显示/隐藏与状态统计自动刷新间隔，修改后立即生效。";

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

  // AP-253：数据库配置加载完成（或其他标签页修改）后同步草稿，避免页面停在挂载时的旧值。
  // 仅在内容有差异时替换，防止「保存 → 事件 → 再保存」循环。
  useEffect(() => {
    setNavDraft((draft) => (JSON.stringify(draft) === JSON.stringify(currentNav) ? draft : currentNav));
  }, [currentNav]);
  useEffect(() => {
    setStatusDraft((draft) => (JSON.stringify(draft) === JSON.stringify(currentStatus) ? draft : currentStatus));
  }, [currentStatus]);
  useEffect(() => {
    setQuickLinksDraft((draft) => (JSON.stringify(draft) === JSON.stringify(currentQuickLinks) ? draft : currentQuickLinks));
  }, [currentQuickLinks]);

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
  useEffect(() => {
    saveQuickLinks(quickLinksDraft);
  }, [quickLinksDraft]);
  // AP-176：刷新间隔存放在后端系统变量表。变量值加载或变化后同步输入框，
  // 用户修改输入框时再显式写回系统变量表，避免页面刚打开时用默认值覆盖服务端已保存的值。
  useEffect(() => {
    setRefreshSeconds(Math.round(currentRefreshMs / 1000));
  }, [currentRefreshMs]);

  const resetNav = () => {
    setNavDraft({ ...DEFAULT_NAV_VISIBILITY });
    setRefreshSeconds(Math.round(DEFAULT_STATS_REFRESH_MS / 1000));
    saveStatsRefreshMs(DEFAULT_STATS_REFRESH_MS);
    setStatusDraft({
      labels: { ...DEFAULT_STATUS_CONFIG.labels },
      enabled: { ...DEFAULT_STATUS_CONFIG.enabled },
      statsEnabled: { ...DEFAULT_STATUS_CONFIG.statsEnabled }
    });
    setQuickLinksDraft(DEFAULT_QUICK_LINKS.map((item) => ({ ...item })));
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
  const systemSettingsVisible = !keyword || "系统设置系统变量表变量状态统计自动刷新间隔秒刷新间隔数量系统监控CPU内存磁盘运行时长数据库负载网络吞吐线程句柄GC回收请求".includes(keyword);
  const statusSettingsVisible = !keyword || "状态配置Ticket 状态显示名称启用DraftTodoIn ProgressWaiting ReplyPending ReleasePending VerificationClosed草稿待办进行中待回复待发布待验收已关闭".includes(keyword)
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
        <GlobalHeaderCenter />
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell nav-settings-shell" id="settings-top">
        <div className="nav-settings-layout">
          {/* AP-276：左侧目录保留；「状态设置」「MCP 调用日志」「Agent 处理日志」不再单列目录项，改为对应目录项内容区顶部 Tab */}
          <aside className="nav-settings-sidebar" aria-label="设置目录">
            <div className="nav-settings-sidebar-heading">设置</div>
            <nav className="nav-settings-side-nav" aria-label="设置分类">
              {SETTINGS_MENU.map((group) => (
                <button
                  type="button"
                  key={group.key}
                  className={`nav-settings-side-item${activeGroup.key === group.key ? " active" : ""}`}
                  aria-current={activeGroup.key === group.key ? "page" : undefined}
                  onClick={() => selectTab(group.tabs[0].key)}
                >
                  <SidebarIcon kind={group.icon} />
                  <span>{group.label}</span>
                </button>
              ))}
            </nav>
          </aside>

          <div className="nav-settings-main">
            {activeGroup.tabs.length > 1 ? (
              <div className="nav-settings-subtabs" role="tablist" aria-label={`${activeGroup.label}子分类`}>
                {activeGroup.tabs.map((tab) => (
                  <button
                    type="button"
                    role="tab"
                    key={tab.key}
                    aria-selected={activeTab === tab.key}
                    className={`nav-settings-subtab${activeTab === tab.key ? " active" : ""}`}
                    onClick={() => selectTab(tab.key)}
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            ) : null}

            <div className="nav-settings-body">
              {activeTab === "logs" ? <ApiLogSettings /> : activeTab === "performance" ? <ApiPerformanceSettings /> : activeTab === "services" ? <ServiceManagementSettings /> : activeTab === "mcp" ? <McpSettings /> : activeTab === "mcpLogs" ? <McpCallLogs /> : activeTab === "releases" ? <ReleaseLogSettings /> : activeTab === "agents" ? <AgentActivityLogSettings /> : activeTab === "agentManage" ? <AgentManagementSettings /> : activeTab === "system" ? <SystemMonitorSettings /> : (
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
                <h1>{settingsTabTitle}</h1>
                <p className="muted">{settingsTabDescription}</p>
              </div>
            </section>

            {isLoading ? <p className="muted">正在加载项目设置…</p> : null}
            {error ? <p className="form-error">{(error as Error).message}</p> : null}
            {notice ? <p className="form-success" role="status">{notice}</p> : null}
            {saveAutoExecute.isError ? <p className="form-error">{(saveAutoExecute.error as Error).message}</p> : null}

            {activeTab === "display" && systemSettingsVisible ? (
              <section className="panel nav-settings-panel" id="settings-system" aria-label="系统设置">
                <h2>系统设置</h2>
                {/* AP-176：两个系统变量统一放进同一张「系统变量表」，不再一个变量一个独立表单块。 */}
                <p className="muted">系统变量统一维护在下表中（存放于后端系统变量表），修改后立即生效；顶部状态统计栏默认每 3 秒刷新。</p>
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
                          顶部状态统计栏（待办 / 进行中 / 待发布 / 待验收）的自动刷新间隔，取值范围 {MIN_STATS_REFRESH_SECONDS}–{MAX_STATS_REFRESH_SECONDS} 秒，默认 3 秒。
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {activeTab === "status" && statusSettingsVisible ? (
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
                          <td><strong>{STATUS_COLUMN_NAMES[category]}</strong></td>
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

            {/* AP-288：左侧区域快捷链接配置（显示名称、地址与顺序，修改后立即生效并持久化） */}
            {activeTab === "display" && (!query || "快捷链接左侧区域名称地址顺序".includes(query)) ? (
              <section className="panel nav-settings-panel" id="quick-links" aria-label="快捷链接">
                <div className="nav-settings-toolbar">
                  <div>
                    <h2>快捷链接</h2>
                    <p className="muted">配置每个页面左侧显示的快捷链接，可编辑名称、地址与上下顺序，修改后立即生效。</p>
                  </div>
                  <div className="heading-actions">
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => setQuickLinksDraft((prev) => [...normalizeQuickLinks(prev), { id: `link-${Date.now()}`, label: "新链接", url: "/" }])}
                    >
                      添加链接
                    </button>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="all-issues-table" aria-label="快捷链接配置">
                    <thead>
                      <tr>
                        <th>顺序</th>
                        <th>名称</th>
                        <th>地址</th>
                        <th>操作</th>
                      </tr>
                    </thead>
                    <tbody>
                      {quickLinksDraft.map((link, index) => (
                        <tr key={link.id}>
                          <td>{index + 1}</td>
                          <td>
                            <input
                              aria-label={`快捷链接名称：${index + 1}`}
                              value={link.label}
                              onChange={(event) => setQuickLinksDraft((prev) => prev.map((item, i) => i === index ? { ...item, label: event.target.value } : item))}
                            />
                          </td>
                          <td>
                            <input
                              aria-label={`快捷链接地址：${index + 1}`}
                              value={link.url}
                              onChange={(event) => setQuickLinksDraft((prev) => prev.map((item, i) => i === index ? { ...item, url: event.target.value } : item))}
                            />
                          </td>
                          <td>
                            <div className="heading-actions">
                              <button
                                type="button"
                                className="button ghost small"
                                aria-label={`上移快捷链接：${link.label}`}
                                disabled={index === 0}
                                onClick={() => setQuickLinksDraft((prev) => {
                                  if (index === 0) return prev;
                                  const next = [...prev];
                                  [next[index - 1], next[index]] = [next[index], next[index - 1]];
                                  return next;
                                })}
                              >
                                上移
                              </button>
                              <button
                                type="button"
                                className="button ghost small"
                                aria-label={`下移快捷链接：${link.label}`}
                                disabled={index === quickLinksDraft.length - 1}
                                onClick={() => setQuickLinksDraft((prev) => {
                                  if (index >= prev.length - 1) return prev;
                                  const next = [...prev];
                                  [next[index], next[index + 1]] = [next[index + 1], next[index]];
                                  return next;
                                })}
                              >
                                下移
                              </button>
                              <button
                                type="button"
                                className="button ghost small"
                                aria-label={`删除快捷链接：${link.label}`}
                                onClick={() => setQuickLinksDraft((prev) => prev.filter((_, i) => i !== index))}
                              >
                                删除
                              </button>
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </section>
            ) : null}

            {/* AP-289：显示设置中可配置顶部状态统计显示哪几种状态 */}
            {activeTab === "display" && (!query || "顶部状态统计显示的状态待办进行中待回复待发布待验收".includes(query)) ? (
              <section className="panel nav-settings-panel" id="settings-stats" aria-label="顶部状态统计显示的状态">
                <h2>顶部状态统计显示的状态</h2>
                <p className="muted">勾选需要显示在顶部状态统计栏中的状态，修改后立即全站生效。</p>
                <div className="nav-settings-list">
                  {STAT_CATEGORIES.map((category) => (
                    <label className="checkbox" key={category}>
                      <input
                        type="checkbox"
                        aria-label={`顶部状态统计显示：${statusDraft.labels[category] ?? DEFAULT_STATUS_CONFIG.labels[category]}`}
                        checked={statusDraft.statsEnabled?.[category] !== false}
                        onChange={(event) => setStatusDraft((prev) => ({
                          ...prev,
                          statsEnabled: { ...prev.statsEnabled, [category]: event.target.checked }
                        }))}
                      />
                      <span>{statusDraft.labels[category] ?? DEFAULT_STATUS_CONFIG.labels[category]}</span>
                    </label>
                  ))}
                </div>
              </section>
            ) : null}

            {activeTab === "display" && visibleNavGroups.map((group) => (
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

            {activeTab === "projects" && overviewVisible ? (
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
                              <Link className="settings-project-link" to={`/${project.key}/board`}>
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
                                <Link className="button ghost small" to={`/${project.key}/settings`}>项目设置</Link>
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
        </div>
      </main>
      <ScrollControls />
    </div>
  );
}
