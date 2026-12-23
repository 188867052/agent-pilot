import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { SSO_SITES } from "../lib/sites";
import { projectAccentColor } from "../lib/project-color";

/** 左上角品牌区：点击箭头展开共用 SSO 的站点列表。 */
export function SiteSwitcher() {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handlePointerDown = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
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
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <Link to="/" className="brand" title="返回 Agent Pilot 项目列表" onClick={() => setOpen(false)}>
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
          {SSO_SITES.map((site) => {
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
                onClick={() => setOpen(false)}
              >
                {content}
              </Link>
            ) : (
              <a
                key={site.label}
                href={site.url}
                className="site-switcher-item"
                role="menuitem"
                onClick={() => setOpen(false)}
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
