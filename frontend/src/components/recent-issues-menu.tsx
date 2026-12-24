import { useEffect, useId, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { clearRecentIssues, useRecentIssues } from "../lib/recent-issues";

/** AP-153 追评：顶部导航栏「设置」右侧的最近访问 issue 下拉菜单，鼠标悬停展开。 */
export default function RecentIssuesMenu() {
  const items = useRecentIssues();
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement>(null);
  const menuId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointerDown = (event: MouseEvent) => {
      if (!wrapRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("mousedown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("mousedown", onPointerDown);
    };
  }, [open]);

  return (
    <div
      className="recent-issues-menu"
      ref={wrapRef}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        type="button"
        className="tab recent-issues-trigger"
        aria-haspopup="menu"
        aria-expanded={open}
        aria-controls={menuId}
        onClick={() => setOpen((value) => !value)}
      >
        最近访问
      </button>
      {open ? (
        <div className="recent-issues-dropdown" id={menuId}>
          <div className="recent-issues-panel">
            <div className="recent-issues-head">
              <span className="recent-issues-label">最近访问的 issue</span>
              {items.length > 0 ? (
                <button
                  type="button"
                  className="link-button recent-issues-clear"
                  aria-label="清空最近访问"
                  onClick={clearRecentIssues}
                >
                  清空
                </button>
              ) : null}
            </div>
            {items.length === 0 ? (
              <p className="recent-issues-empty">暂无最近访问的 issue</p>
            ) : (
              <div className="recent-issues-list" role="menu" aria-label="最近访问的 issue 列表">
                {items.map((item) => (
                  <Link
                    className="recent-issue-chip"
                    key={item.key}
                    to={`/p/issues/${item.key}`}
                    role="menuitem"
                    title={`${item.key} ${item.title}`}
                    onClick={() => setOpen(false)}
                  >
                    <span className="recent-issue-key">{item.key}</span>
                    <span className="recent-issue-title">{item.title}</span>
                  </Link>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
