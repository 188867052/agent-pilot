import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";

interface HeaderMenuProps {
  projectKey: string;
}

/**
 * AP-231：顶部导航栏右侧的三点「⋯」菜单（类似 Chrome 右上角菜单）。
 * 项目页与工单详情页共用；原导航栏里的「设置」「关于」收进此菜单。
 */
export default function HeaderMenu({ projectKey }: HeaderMenuProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open]);

  return (
    <div className="header-menu" ref={containerRef}>
      <button
        type="button"
        className="icon-button header-menu-trigger"
        aria-label="导航栏设置"
        aria-haspopup="menu"
        aria-expanded={open}
        title="导航栏设置"
        onClick={() => setOpen((current) => !current)}
      >
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          <circle cx="12" cy="5" r="1.9" />
          <circle cx="12" cy="12" r="1.9" />
          <circle cx="12" cy="19" r="1.9" />
        </svg>
      </button>
      {open ? (
        <div className="header-menu-popover" role="menu" aria-label="导航栏设置菜单">
          <div className="header-menu-heading">导航栏设置</div>
          <Link role="menuitem" to={`/${projectKey}/settings`} onClick={() => setOpen(false)}>
            项目设置
          </Link>
          <Link role="menuitem" to="/settings" onClick={() => setOpen(false)}>
            全局设置
          </Link>
          <div className="header-menu-divider" />
          <Link role="menuitem" to={`/${projectKey}/readme`} onClick={() => setOpen(false)}>
            关于
          </Link>
        </div>
      ) : null}
    </div>
  );
}
