import { Link } from "react-router-dom";
import { clearRecentIssues, useRecentIssues } from "../lib/recent-issues";

/** AP-153: 页面上方显示最近访问的 issue，点击可快速回到详情页。 */
export default function RecentIssuesBar() {
  const items = useRecentIssues();
  if (items.length === 0) return null;

  return (
    <div className="recent-issues-bar" role="region" aria-label="最近访问的 issue">
      <span className="recent-issues-label">最近访问</span>
      <div className="recent-issues-list">
        {items.map((item) => (
          <Link
            className="recent-issue-chip"
            key={item.key}
            to={`/p/issues/${item.key}`}
            title={`${item.key} ${item.title}`}
          >
            <span className="recent-issue-key">{item.key}</span>
            <span className="recent-issue-title">{item.title}</span>
          </Link>
        ))}
      </div>
      <button
        type="button"
        className="link-button recent-issues-clear"
        aria-label="清空最近访问"
        onClick={clearRecentIssues}
      >
        清空
      </button>
    </div>
  );
}
