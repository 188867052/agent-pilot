import { useCallback, useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CURRENT_SITE, cachedSsoSites, loadSsoSites, type SsoSite } from "../lib/sites";
import { projectAccentColor } from "../lib/project-color";
import { isNavVisible, useNavVisibility } from "../lib/nav-visibility";
import { ApProjectIcon } from "./robot-icon";

/** AP-100: 鼠标移出站点菜单后的延迟收起时间（毫秒），留出移动到菜单的缓冲。 */
export const SITE_SWITCHER_CLOSE_DELAY_MS = 450;

function SiteIcon({ mark, current = false }: { mark: string; current?: boolean }) {
  const robot = current || mark === CURRENT_SITE.mark;
  return (
    <span
      className={`site-switcher-icon${robot ? " ap-robot-badge" : ""}`}
      style={robot
        ? { background: "transparent", borderColor: "transparent" }
        : { background: projectAccentColor(mark), color: "#fff", borderColor: "transparent" }}
    >
      {robot ? <ApProjectIcon size={30} /> : mark}
    </span>
  );
}

/** 左上角品牌区：点击箭头展开共用 SSO 的站点列表。 */
export function SiteSwitcher() {
  const [open, setOpen] = useState(false);
  // AP-237：是否展示「其他站点快捷链接」下拉，由系统设置（显示设置 → 全局导航链接）控制。
  const visibility = useNavVisibility();
  const showSiteLinks = isNavVisible(visibility, "global:sites");
  // 首屏只渲染当前站点，其它站点从接口取；已有缓存时直接复用，避免展开瞬间闪空白。
  const [sites, setSites] = useState<SsoSite[]>(() => cachedSsoSites() ?? []);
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

  const cancelAndClose = useCallback(() => {
    cancelClose();
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!showSiteLinks) cancelAndClose();
  }, [showSiteLinks, cancelAndClose]);

  const refresh = useCallback(() => {
    loadSsoSites().then(setSites);
  }, []);

  // AP-226：当前站点与其它站点一样由 SSO 下发显示名/说明；接口未返回或不可达时回退本地品牌常量。
  const currentSite = sites.find((site) => site.clientId === CURRENT_SITE.clientId) ?? CURRENT_SITE;
  const otherSites = sites.filter((site) => site.clientId !== CURRENT_SITE.clientId);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        cancelAndClose();
      }
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        cancelAndClose();
      }
    };

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [open, cancelAndClose]);

  return (
    <div
      className={`site-switcher${showSiteLinks ? "" : " site-links-hidden"}`}
      ref={rootRef}
      onMouseEnter={() => {
        if (!showSiteLinks) return;
        cancelClose();
        setOpen(true);
        refresh();
      }}
      onMouseLeave={showSiteLinks ? scheduleClose : undefined}
    >
      <Link to="/" className="brand" title="返回 Agent Pilot 项目列表" onClick={cancelAndClose}>
        <span className="brand-mark ap-robot-badge"><ApProjectIcon size={30} /></span>
        <span className="brand-text">{CURRENT_SITE.label}</span>
      </Link>
      {showSiteLinks ? (
        <button
          type="button"
          className={`site-switcher-toggle${open ? " open" : ""}`}
          aria-label="切换站点"
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={() => {
            setOpen(true);
            refresh();
          }}
        >
          <svg width="12" height="12" viewBox="0 0 12 12" aria-hidden="true">
            <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </button>
      ) : null}

      {showSiteLinks && open ? (
        <div className="site-switcher-menu" role="menu">
          <Link
            to="/"
            className="site-switcher-item current"
            role="menuitem"
            onClick={cancelAndClose}
          >
            <SiteIcon mark={currentSite.mark} current />
            <span className="site-switcher-meta">
              <span className="site-switcher-label">{currentSite.label}</span>
              <span className="site-switcher-desc">{currentSite.description}</span>
            </span>
            <span className="site-switcher-current">当前</span>
          </Link>

          {otherSites.map((site) => (
            <a
              key={site.clientId}
              href={site.url}
              className="site-switcher-item"
              role="menuitem"
              onClick={cancelAndClose}
            >
              <SiteIcon mark={site.mark} />
              <span className="site-switcher-meta">
                <span className="site-switcher-label">{site.label}</span>
                <span className="site-switcher-desc">{site.description}</span>
              </span>
            </a>
          ))}
        </div>
      ) : null}
    </div>
  );
}
