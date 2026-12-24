import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../app-context";
import { SiteSwitcher } from "../components/site-switcher";
import GlobalTabs from "../components/global-tabs";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import { DEFAULT_NAV_VISIBILITY, NAV_LINK_GROUPS, saveNavVisibility, useNavVisibility } from "../lib/nav-visibility";

type SidebarKey = "all" | "global" | "project" | "overview";

const SIDEBAR_ITEMS: { key: SidebarKey; label: string; icon: "all" | "global" | "project" | "overview" }[] = [
  { key: "all", label: "全部导航", icon: "all" },
  { key: "global", label: "全局导航链接", icon: "global" },
  { key: "project", label: "项目导航链接", icon: "project" },
  { key: "overview", label: "项目设置总览", icon: "overview" }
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

/** AP-117 / AP-121: 导航设置，配置顶部全局/项目导航中显示与隐藏哪些链接；侧边栏分类风格参考浏览器设置页。 */
export default function NavigationSettingsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const current = useNavVisibility();
  const [draft, setDraft] = useState(current);
  const [notice, setNotice] = useState("");
  const [active, setActive] = useState<SidebarKey>("all");
  const [query, setQuery] = useState("");

  const save = () => {
    saveNavVisibility(draft);
    setNotice("导航设置已保存并立即生效");
  };

  const reset = () => {
    setDraft({ ...DEFAULT_NAV_VISIBILITY });
    setNotice("已恢复默认显示，点击「保存设置」生效");
  };

  const visibleGroups = useMemo(() => NAV_LINK_GROUPS.map((group) => {
    const groupKey: SidebarKey = group.title === "全局导航链接" ? "global" : "project";
    const keyword = query.trim().toLowerCase();
    return {
      ...group,
      items: group.items.filter((item) =>
        (active === "all" || active === groupKey) &&
        (!keyword || group.title.toLowerCase().includes(keyword) || item.label.toLowerCase().includes(keyword))
      )
    };
  }).filter((group) => group.items.length > 0), [active, query]);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          <GlobalTabs />
        </div>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell nav-settings-shell">
        <div className="nav-settings-layout">
          <aside className="nav-settings-sidebar" aria-label="导航设置分类">
            <div className="nav-settings-sidebar-heading">设置</div>
            <nav className="nav-settings-side-nav" aria-label="设置分类">
              {SIDEBAR_ITEMS.map((item) =>
                item.key === "overview" ? (
                  <Link className="nav-settings-side-item" key={item.key} to="/settings">
                    <SidebarIcon kind={item.icon} />
                    <span>{item.label}</span>
                  </Link>
                ) : (
                  <button
                    type="button"
                    key={item.key}
                    className={`nav-settings-side-item${active === item.key ? " active" : ""}`}
                    aria-current={active === item.key ? "page" : undefined}
                    onClick={() => setActive(item.key)}
                  >
                    <SidebarIcon kind={item.icon} />
                    <span>{item.label}</span>
                  </button>
                )
              )}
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
                <button type="button" className="button ghost small" onClick={reset}>恢复默认</button>
                <button type="button" className="button primary small" onClick={save}>保存设置</button>
              </div>
            </div>

            <section className="page-heading compact nav-settings-heading">
              <div>
                <p className="eyebrow">全局设置 · 导航设置</p>
                <h1>导航设置</h1>
                <p className="muted">选择要在顶部导航中显示或隐藏的链接；「设置」入口始终保留，便于随时返回。</p>
              </div>
            </section>

            {notice ? <p className="form-success" role="status">{notice}</p> : null}

            {visibleGroups.map((group) => (
              <section className="panel nav-settings-panel" key={group.title} aria-label={group.title}>
                <h2>{group.title}</h2>
                <div className="nav-settings-list">
                  {group.items.map((item) => (
                    <label className="checkbox" key={item.key}>
                      <input
                        type="checkbox"
                        aria-label={`${group.title}：显示${item.label}`}
                        checked={draft[item.key] !== false}
                        onChange={(event) => setDraft((prev) => ({ ...prev, [item.key]: event.target.checked }))}
                      />
                      <span>{item.label}</span>
                    </label>
                  ))}
                </div>
              </section>
            ))}

            <p className="muted nav-settings-footer">
              需要查看各项目自动执行开关？前往 <Link to="/settings">项目设置总览</Link>。
            </p>
          </div>
        </div>
      </main>
      <ScrollControls />
    </div>
  );
}
