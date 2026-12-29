import { Link, useLocation } from "react-router-dom";
import { isExternalQuickLink, useQuickLinks } from "../lib/quick-links";

/** AP-288：每个页面左侧显示的可配置快捷链接区域。
 *  AP-292：去掉「快捷链接」标题与管理按钮（管理入口在 系统设置 → 显示设置 → 快捷链接），
 *  侧栏在左侧区域垂直居中、去除背景卡片；链接文字不加粗。 */
export default function QuickLinksSidebar() {
  const links = useQuickLinks();
  const location = useLocation();

  return (
    <aside className="quick-links-sidebar" aria-label="快捷链接">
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
