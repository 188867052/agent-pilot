import { useQueries } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { PriorityBadge, TypeBadge } from "../components/badges";
import GlobalHeaderCenter from "../components/global-header-center";
import { RelativeTime } from "../components/relative-time";
import ScrollControls from "../components/scroll-controls";
import { SiteSwitcher } from "../components/site-switcher";
import { ListSkeleton } from "../components/skeleton";
import UserBadge from "../components/user-badge";
import { issueDetailPath } from "../hooks/use-open-issue";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { useActiveTab } from "../lib/active-tab";
import { projectAccentStyle } from "../lib/project-color";
import { useStatsRefreshMs } from "../lib/stats-refresh";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { IssueSummary } from "../lib/types";

const PAGE_SIZE = 20;

type BacklogRow = IssueSummary & { projectKey: string };

/** AP-291: 全局 Backlog —— 汇总所有项目未进入迭代的 Backlog 问题，供顶栏「Backlog」视图导航直达。 */
export default function GlobalBacklogPage() {
  const { user, accountEmail, signOut } = useAuth();
  const statusConfig = useStatusConfig();
  const { data: projects } = useProjects();
  const refreshMs = useStatsRefreshMs();
  const active = useActiveTab();
  const [searchText, setSearchText] = useState("");
  const [page, setPage] = useState(1);

  const projectKeys = useMemo(() => (projects ?? []).map((item) => item.key), [projects]);
  // 与全局列表共用项目查询键与刷新周期，保证顶部状态统计、Backlog 与各项目页数据同步。
  const results = useQueries({
    queries: projectKeys.map((key) => ({
      queryKey: [...projectQueryKey(key), "issues", "backlog"],
      queryFn: () => apiRequest<IssueSummary[]>(`/projects/${key}/issues?backlog=true&sort=updated`),
      enabled: Boolean(key),
      staleTime: 0,
      refetchInterval: active ? refreshMs : false,
      refetchIntervalInBackground: false,
    })),
  });
  const loading = results.some((item) => item.isLoading);
  const failed = results.find((item) => item.isError);

  const rows = useMemo(() => {
    const list: BacklogRow[] = [];
    results.forEach((result, index) => {
      const projectKey = projectKeys[index];
      for (const issue of result.data ?? []) list.push({ ...issue, projectKey });
    });
    return list.sort((a, b) => String(b.updatedAtUtc).localeCompare(String(a.updatedAtUtc)));
  }, [results, projectKeys]);

  const filtered = useMemo(() => {
    const term = searchText.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter((issue) => `${issue.key} ${issue.title} ${issue.projectKey}`.toLowerCase().includes(term));
  }, [rows, searchText]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const start = (currentPage - 1) * PAGE_SIZE;
  const paged = filtered.slice(start, start + PAGE_SIZE);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
        </div>
        <GlobalHeaderCenter />
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell">
        <section className="page-heading compact">
          <div>
            <p className="eyebrow">全局视图</p>
            <h1>Backlog</h1>
            <p className="muted">{loading ? "查询中…" : `${filtered.length} 条未排期问题`}</p>
          </div>
          <div className="heading-actions">
            <Link className="button ghost small" to="/issues">
              查看所有 issue
            </Link>
          </div>
        </section>

        <section className="filter-bar panel" aria-label="全局 Backlog 筛选">
          <input
            className="filter-search"
            aria-label="搜索 Backlog"
            placeholder="搜索标题、编号或项目…"
            value={searchText}
            onChange={(event) => {
              setSearchText(event.target.value);
              setPage(1);
            }}
          />
          <button
            type="button"
            className="button ghost small"
            onClick={() => {
              setSearchText("");
              setPage(1);
            }}
          >
            清空筛选
          </button>
        </section>

        {loading ? (
          <div className="panel skeleton-panel">
            <ListSkeleton />
          </div>
        ) : null}
        {failed ? <p className="form-error">{(failed.error as Error).message}</p> : null}

        <section className="panel all-issues-panel">
          <div className="all-issues-count muted tiny">共 {filtered.length} 条</div>
          <table className="all-issues-table" aria-label="全局 Backlog 列表">
            <thead>
              <tr>
                <th>编号</th>
                <th>标题</th>
                <th>项目</th>
                <th>类型</th>
                <th>优先级</th>
                <th>状态</th>
                <th>负责人</th>
                <th>更新时间</th>
              </tr>
            </thead>
            <tbody>
              {paged.map((issue) => (
                <tr key={`${issue.projectKey}-${issue.id}`}>
                  <td className="issue-key">
                    <Link to={issueDetailPath(issue.key)}>{issue.key}</Link>
                  </td>
                  <td>
                    <Link to={issueDetailPath(issue.key)}>{issue.title}</Link>
                  </td>
                  <td>
                    <span className="project-key accent" style={projectAccentStyle(issue.projectKey)}>
                      {issue.projectKey}
                    </span>
                  </td>
                  <td>
                    <TypeBadge type={issue.type} />
                  </td>
                  <td>
                    <PriorityBadge priority={issue.priority} />
                  </td>
                  <td>{resolveDisplayStatusLabel(statusConfig, issue.columnCategory, issue.columnName)}</td>
                  <td>{issue.assignee?.displayName ?? "—"}</td>
                  <td>
                    <RelativeTime value={issue.updatedAtUtc} />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {filtered.length === 0 && !loading ? <p className="column-empty">没有符合条件的 Backlog 问题</p> : null}
          {filtered.length > 0 ? (
            <nav className="pagination" aria-label="全局 Backlog 分页">
              <span className="pagination-info muted tiny">
                第 {start + 1}–{Math.min(start + PAGE_SIZE, filtered.length)} 条 / 共 {filtered.length} 条
              </span>
              <div className="pagination-actions">
                <button
                  type="button"
                  className="button ghost small"
                  disabled={currentPage <= 1}
                  onClick={() => setPage(currentPage - 1)}
                >
                  上一页
                </button>
                <span className="muted tiny">
                  {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  className="button ghost small"
                  disabled={currentPage >= totalPages}
                  onClick={() => setPage(currentPage + 1)}
                >
                  下一页
                </button>
              </div>
            </nav>
          ) : null}
        </section>
      </main>
      <ScrollControls />
    </div>
  );
}
