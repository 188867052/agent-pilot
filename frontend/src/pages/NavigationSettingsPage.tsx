import { useState } from "react";
import { Link } from "react-router-dom";
import { useAuth } from "../app-context";
import { SiteSwitcher } from "../components/site-switcher";
import GlobalTabs from "../components/global-tabs";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import { DEFAULT_NAV_VISIBILITY, NAV_LINK_GROUPS, saveNavVisibility, useNavVisibility } from "../lib/nav-visibility";

/** AP-117: 导航设置，配置顶部全局/项目导航中显示与隐藏哪些链接。 */
export default function NavigationSettingsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const current = useNavVisibility();
  const [draft, setDraft] = useState(current);
  const [notice, setNotice] = useState("");

  const save = () => {
    saveNavVisibility(draft);
    setNotice("导航设置已保存并立即生效");
  };

  const reset = () => {
    setDraft({ ...DEFAULT_NAV_VISIBILITY });
    setNotice("已恢复默认显示，点击「保存设置」生效");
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
      <main className="page-shell">
        <section className="page-heading compact">
          <div>
            <p className="eyebrow">全局设置 · 导航设置</p>
            <h1>导航设置</h1>
            <p className="muted">选择要在顶部导航中显示或隐藏的链接；「设置」入口始终保留，便于随时返回。</p>
          </div>
          <div className="heading-actions">
            <button type="button" className="button ghost small" onClick={reset}>恢复默认</button>
            <button type="button" className="button primary small" onClick={save}>保存设置</button>
          </div>
        </section>

        {notice ? <p className="form-success" role="status">{notice}</p> : null}

        {NAV_LINK_GROUPS.map((group) => (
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
      </main>
      <ScrollControls />
    </div>
  );
}
