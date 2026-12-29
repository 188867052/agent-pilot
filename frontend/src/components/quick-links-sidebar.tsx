import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import {
  DEFAULT_QUICK_LINKS,
  isExternalQuickLink,
  normalizeQuickLinkUrl,
  saveQuickLinks,
  useQuickLinks,
  type QuickLink
} from "../lib/quick-links";

/** AP-288：每个页面左侧显示的可配置快捷链接区域，点击「管理」弹框直接编辑 URL 与显示文字。 */
export default function QuickLinksSidebar() {
  const links = useQuickLinks();
  const location = useLocation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<QuickLink[]>([]);

  useEffect(() => {
    if (!editing) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setEditing(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [editing]);

  const openEditor = () => {
    setDraft(links.map((item) => ({ ...item })));
    setEditing(true);
  };

  const commit = (next: QuickLink[]) => {
    setDraft(next);
    // 输入过程中允许临时不完整；归一化后仅保存有效项，左侧区域即时生效。
    saveQuickLinks(next);
  };

  const update = (index: number, patch: { label?: string; url?: string }) => {
    commit(draft.map((item, idx) => (idx === index ? { ...item, ...patch } : item)));
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= draft.length) return;
    const next = [...draft];
    [next[index], next[target]] = [next[target], next[index]];
    commit(next);
  };

  const remove = (index: number) => {
    commit(draft.filter((_, idx) => idx !== index));
  };

  const add = () => {
    if (draft.length >= 20) return;
    commit([...draft, { id: `link-${Date.now()}`, label: "新链接", url: "/" }]);
  };

  return (
    <>
      <aside className="quick-links-sidebar" aria-label="快捷链接">
        <div className="quick-links-heading">
          <span>快捷链接</span>
          <button
            type="button"
            className="quick-links-manage"
            aria-label="管理快捷链接"
            title="管理快捷链接"
            onClick={openEditor}
          >
            管理
          </button>
        </div>
        <nav className="quick-links-list" aria-label="快捷链接列表">
          {links.map((link) => {
            const external = isExternalQuickLink(link.url);
            const active = !external && (link.url === "/" ? location.pathname === "/" : location.pathname === link.url || location.pathname.startsWith(`${link.url}/`));
            if (external) {
              return (
                <a
                  key={link.id}
                  className={`quick-links-item${active ? " active" : ""}`}
                  href={link.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  title={link.url}
                >
                  <span className="quick-links-label">{link.label}</span>
                  <span className="quick-links-external" aria-hidden="true">↗</span>
                </a>
              );
            }
            return (
              <Link
                key={link.id}
                className={`quick-links-item${active ? " active" : ""}`}
                to={link.url}
                title={link.url}
              >
                <span className="quick-links-label">{link.label}</span>
              </Link>
            );
          })}
        </nav>
      </aside>

      {editing && (
        <div className="quick-links-modal-backdrop" onMouseDown={(event) => {
          if (event.target === event.currentTarget) setEditing(false);
        }}>
          <div className="quick-links-modal" role="dialog" aria-modal="true" aria-label="快捷链接设置">
            <div className="quick-links-modal-head">
              <strong>快捷链接设置</strong>
              <button type="button" className="icon-btn" aria-label="关闭" onClick={() => setEditing(false)}>×</button>
            </div>
            <p className="quick-links-modal-hint">设置显示文字与 URL（站内路径如 /board，或 https:// 外链），修改即时生效并同步到所有页面。</p>
            <div className="quick-links-edit-list">
              {draft.map((link, index) => (
                <div className="quick-links-edit-row" key={link.id}>
                  <input
                    aria-label={`显示文字 ${index + 1}`}
                    value={link.label}
                    maxLength={40}
                    placeholder="显示文字"
                    onChange={(event) => update(index, { label: event.target.value })}
                  />
                  <input
                    aria-label={`URL ${index + 1}`}
                    value={link.url}
                    maxLength={500}
                    placeholder="/board 或 https://..."
                    onChange={(event) => update(index, { url: event.target.value })}
                    onBlur={(event) => update(index, { url: normalizeQuickLinkUrl(event.target.value) || event.target.value })}
                  />
                  <button type="button" aria-label={`上移 ${link.label}`} disabled={index === 0} onClick={() => move(index, -1)}>↑</button>
                  <button type="button" aria-label={`下移 ${link.label}`} disabled={index === draft.length - 1} onClick={() => move(index, 1)}>↓</button>
                  <button type="button" aria-label={`删除 ${link.label}`} onClick={() => remove(index)}>删除</button>
                </div>
              ))}
            </div>
            <div className="quick-links-modal-actions">
              <button type="button" onClick={add} disabled={draft.length >= 20}>+ 新增链接</button>
              <button type="button" onClick={() => commit(DEFAULT_QUICK_LINKS.map((item) => ({ ...item })))}>恢复默认</button>
              <button type="button" className="primary" onClick={() => setEditing(false)}>完成</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
