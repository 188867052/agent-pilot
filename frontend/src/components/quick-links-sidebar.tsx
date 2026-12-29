import { Link, useLocation } from "react-router-dom";
import { isExternalQuickLink, useQuickLinks } from "../lib/quick-links";

/** AP-288：每个页面左侧显示的可配置快捷链接区域，顺序与内容由显示设置维护。 */
export default function QuickLinksSidebar() {
  const links = useQuickLinks();
  const location = useLocation();
  if (links.length === 0) return null;

  return (
    <aside className="quick-links-sidebar" aria-label="快捷链接">
      <div className="quick-links-heading">
        <span>快捷链接</span>
        <Link to="/settings#quick-links" className="quick-links-manage" aria-label="管理快捷链接" title="管理快捷链接">管理</Link>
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
  );
}
