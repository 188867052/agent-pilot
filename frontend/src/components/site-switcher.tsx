import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { isLocalSiteUrl, isSiteReachable, SSO_SITES } from "../lib/sites";
import { projectAccentColor } from "../lib/project-color";

/** AP-100: 鼠标移出站点菜单后的延迟收起时间（毫秒），留出移动到菜单的缓冲。 */
export const SITE_SWITCHER_CLOSE_DELAY_MS = 450;

/** 左上角品牌区：点击箭头展开共用 SSO 的站点列表。 */
export function SiteSwitcher() {
  const [open, setOpen] = useState(false);
  const [reachableLocalSites, setReachableLocalSites] = useState<Record<string, boolean>>({});
  const rootRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);

  const cancelClose = () => {
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };
  const scheduleClose = () => {
    cancelClose();
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      setOpen(false);
    }, SITE_SWITCHER_CLOSE_DELAY_MS);
  };

  useEffect(() => cancelClose, []);

  // AP-76: 本机站点（Workspace）仅在 ping 通时展示。
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    void Promise.all(
      SSO_SITES.filter((site) => isLocalSiteUrl(site.url)).map(async (site) => [site.url, await isSiteReachable(site.url)] as const)
    ).then((entries) => {
      if (!cancelled) setReachableLocalSites(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        cancelClose();
        setOpen(false);
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancelClose();
        setOpen(false);
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open]);

  return (
    <div
      className="site-switcher"
      ref={rootRef}
      onMouseEnter={() => {
        cancelClose();
        setOpen(true);
      }}
      onMouseLeave={scheduleClose}
    >
      <Link to="/" className="brand" title="返回 Agent Pilot 项目列表" onClick={() => { cancelClose(); setOpen(false); }}>
        <span className="brand-mark" style={{ background: projectAccentColor("AP") }}>AP</span>
        <span className="brand-text">Agent Pilot</span>
      </Link>
      <button
        type="button"
        className={`site-switcher-toggle${open ? " open" : ""}`}
        aria-label="切换站点"
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen(true)}
      >
        <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
          <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>

      {open ? (
        <div className="site-switcher-menu" role="menu">
          <p className="site-switcher-title">SSO 站点</p>
          {SSO_SITES.filter((site) => !isLocalSiteUrl(site.url) || reachableLocalSites[site.url] === true).map((site) => {
            const content = (
              <>
                <span
                  className="site-switcher-icon"
                  style={{ background: projectAccentColor(site.mark), color: "#fff", borderColor: "transparent" }}
                >
                  {site.mark}
                </span>
                <span className="site-switcher-meta">
                  <span className="site-switcher-label">{site.label}</span>
                  <span className="site-switcher-desc">{site.description}</span>
                </span>
                {site.current ? <span className="site-switcher-current">当前</span> : null}
              </>
            );

            return site.current ? (
              <Link
                key={site.label}
                to="/"
                className="site-switcher-item current"
                role="menuitem"
                onClick={() => { cancelClose(); setOpen(false); }}
              >
                {content}
              </Link>
            ) : (
              <a
                key={site.label}
                href={site.url}
                className="site-switcher-item"
                role="menuitem"
                onClick={() => { cancelClose(); setOpen(false); }}
              >
                {content}
              </a>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
