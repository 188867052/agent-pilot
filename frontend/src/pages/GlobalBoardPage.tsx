import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { useBoardPageSize } from "../hooks/use-board-page-size";
import { issueDetailPath } from "../hooks/use-open-issue";
import { projectAccentStyle } from "../lib/project-color";
import { formatMonthDay } from "../lib/format";
import { paginate } from "../lib/pagination";
import { PriorityBadge, TypeBadge } from "../components/badges";
import { Avatar } from "../components/avatar";
import { SiteSwitcher } from "../components/site-switcher";
import GlobalTabs from "../components/global-tabs";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import type { ColumnCategory, IssueSummary } from "../lib/types";

type GlobalIssue = IssueSummary & { projectKey: string };

const STATUS_COLUMNS: { category: ColumnCategory; name: string }[] = [
  { category: "Draft", name: "Draft" },
  { category: "Todo", name: "To Do" },
  { category: "InProgress", name: "In Progress" },
  { category: "Done", name: "Done" },
  { category: "Closed", name: "Closed" }
];

/** AP-129: 全部项目看板，按状态分组展示所有项目的 issue，与项目内看板一致。 */
export default function GlobalBoardPage() {
  const { user, accountEmail, signOut } = useAuth();
  const { data: projects, isLoading, error } = useProjects();
  const [searchText, setSearchText] = useState("");
  const [projectFilter, setProjectFilter] = useState("");
  const [columnPages, setColumnPages] = useState<Record<string, number>>({});
  const pageSize = useBoardPageSize();

  const results = useQueries({
    queries: (projects ?? []).map((project) => ({
      queryKey: [...projectQueryKey(project.key), "issues", "sort=updated"],
      queryFn: () => apiRequest<IssueSummary[]>(`/projects/${project.key}/issues?sort=updated`)
    }))
  });

  const allIssues = useMemo<GlobalIssue[]>(() => {
    const rows: GlobalIssue[] = [];
    (projects ?? []).forEach((project, index) => {
      const issues = results[index]?.data;
      if (issues) {
        for (const issue of issues) rows.push({ ...issue, projectKey: project.key });
      }
    });
    return rows;
  }, [projects, results]);

  const keyword = searchText.trim().toLowerCase();
  const filtered = useMemo(() => allIssues.filter((issue) => {
    if (projectFilter && issue.projectKey !== projectFilter) return false;
    if (!keyword) return true;
    return `${issue.projectKey} ${issue.key} ${issue.title}`.toLowerCase().includes(keyword);
  }), [allIssues, projectFilter, keyword]);

  const grouped = useMemo(() => {
    const map = new Map<ColumnCategory, GlobalIssue[]>(STATUS_COLUMNS.map((col) => [col.category, []]));
    for (const issue of filtered) {
      const bucket = map.get(issue.columnCategory) ?? map.get("Draft")!;
      bucket.push(issue);
    }
    for (const bucket of map.values()) {
      bucket.sort((a, b) => b.updatedAtUtc.localeCompare(a.updatedAtUtc));
    }
    return map;
  }, [filtered]);

  const setPage = (category: string, page: number) => setColumnPages((prev) => ({ ...prev, [category]: page }));

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          <GlobalTabs />
        </div>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell">
        <section className="page-heading">
          <div>
            <p className="eyebrow">全局视图</p>
            <h1>全部项目看板</h1>
            <p className="muted">按状态分组查看所有项目的 issue，按最近更新倒序排列。</p>
          </div>
          <div className="heading-actions">
            <input
              className="board-search"
              type="search"
              placeholder="搜索编号、标题或项目…"
              aria-label="搜索全部项目看板"
              value={searchText}
              onChange={(event) => { setSearchText(event.target.value); setColumnPages({}); }}
            />
            <select
              aria-label="按项目筛选"
              value={projectFilter}
              onChange={(event) => { setProjectFilter(event.target.value); setColumnPages({}); }}
            >
              <option value="">全部项目</option>
              {(projects ?? []).map((project) => (
                <option key={project.key} value={project.key}>{project.key} · {project.name}</option>
              ))}
            </select>
          </div>
        </section>

        {isLoading ? <p className="muted">正在加载全部项目看板…</p> : null}
        {error ? <p className="form-error">{(error as Error).message}</p> : null}

        <div className="board" aria-label="全部项目状态看板">
          {STATUS_COLUMNS.map((column) => {
            const items = grouped.get(column.category) ?? [];
            const pageData = paginate(items, columnPages[column.category] ?? 1, pageSize);
            return (
              <section className="board-column" key={column.category} aria-label={`${column.name} ${items.length}`}>
                <header className="board-column-header">
                  <div className="board-column-title">
                    <strong>{column.name}</strong>
                    <span className="count-pill">{items.length}</span>
                  </div>
                </header>
                <div className="board-column-body">
                  {pageData.items.map((issue) => (
                    <Link className="issue-card" key={issue.id} to={issueDetailPath(issue.key)}>
                      <div className="issue-card-top">
                        <span className="project-key accent" style={projectAccentStyle(issue.projectKey)}>{issue.projectKey}</span>
                        <span className="issue-key">{issue.key}</span>
                        {issue.autoExecute ? <span className="auto-execute-badge" title="自动提交代码并部署" aria-label="自动部署机器人">🤖</span> : null}
                      </div>
                      <h3>{issue.title}</h3>
                      <div className="issue-card-foot">
                        <TypeBadge type={issue.type} compact />
                        <PriorityBadge priority={issue.priority} compact />
                        {issue.assignee ? <Avatar user={issue.assignee} size={20} /> : null}
                        <span className="muted">{formatMonthDay(issue.updatedAtUtc)}</span>
                      </div>
                    </Link>
                  ))}
                  {pageData.totalPages > 1 ? (
                    <div className="board-pagination">
                      <span className="board-page-indicator">第 {pageData.page} / {pageData.totalPages} 页 · 共 {items.length} 条</span>
                      <div className="board-pagination-actions">
                        <button type="button" className="button ghost small" disabled={pageData.page <= 1}
                          onClick={() => setPage(column.category, pageData.page - 1)}>上一页</button>
                        <button type="button" className="button ghost small" disabled={pageData.page >= pageData.totalPages}
                          onClick={() => setPage(column.category, pageData.page + 1)}>下一页</button>
                      </div>
                    </div>
                  ) : null}
                </div>
              </section>
            );
          })}
        </div>
      </main>
      <ScrollControls />
    </div>
  );
}
