import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { useQueries } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { useProjects } from "../hooks/use-project-data";
import { ISSUE_TYPES, ISSUE_TYPE_LABEL, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { DEFAULT_SORT_DIRECTION, sortIssues, type SortField } from "../lib/sort-issues";
import { pageNumbers, paginate } from "../lib/pagination";
import { projectAccentStyle } from "../lib/project-color";
import { issueDetailPath } from "../hooks/use-open-issue";
import { SiteSwitcher } from "../components/site-switcher";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import { PriorityBadge, TypeBadge } from "../components/badges";
import { Avatar } from "../components/avatar";
import type { IssueSummary } from "../lib/types";

const PAGE_SIZE = 20;
type GlobalIssue = IssueSummary & { projectKey: string };

/** AP-69: 汇总所有项目的 issue 列表，参考项目列表页筛选与分页样式。 */
export default function AllIssuesPage() {
  const { user, accountEmail, signOut } = useAuth();
  const { data: projects } = useProjects();
  const [projectFilter, setProjectFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  // AP-77: 默认按最近更新倒序；点击表头切换列排序与升降序。
  const [sortField, setSortField] = useState<SortField | null>(null);
  const [sortDirection, setSortDirection] = useState<"asc" | "desc">("desc");

  const toggleSort = (field: SortField) => {
    if (sortField !== field) {
      setSortField(field);
      setSortDirection(DEFAULT_SORT_DIRECTION[field]);
    } else {
      setSortDirection((direction) => (direction === "asc" ? "desc" : "asc"));
    }
    setPage(1);
  };

  const projectKeys = useMemo(() => (projects ?? []).map((item) => item.key), [projects]);
  const results = useQueries({
    queries: projectKeys.map((key) => ({
      queryKey: ["all-issues", key],
      queryFn: () => apiRequest<IssueSummary[]>(`/projects/${key}/issues?sort=updated`),
      enabled: Boolean(key)
    }))
  });
  const loading = results.some((item) => item.isLoading);
  const failed = results.find((item) => item.isError);

  const allIssues = useMemo(() => {
    const rows: GlobalIssue[] = [];
    results.forEach((result, index) => {
      if (!result.data) return;
      for (const issue of result.data) {
        const projectKey = projectKeys[index];
        if (projectFilter && projectKey !== projectFilter) continue;
        if (typeFilter && issue.type !== typeFilter) continue;
        if (priorityFilter && issue.priority !== priorityFilter) continue;
        const term = search.trim().toLowerCase();
        if (term && !`${issue.key} ${issue.title}`.toLowerCase().includes(term)) continue;
        rows.push({ ...issue, projectKey });
      }
    });
    return rows.sort((a, b) => String(b.updatedAtUtc).localeCompare(String(a.updatedAtUtc)));
  }, [results, projectKeys, projectFilter, typeFilter, priorityFilter, search]);

  const sortedIssues = useMemo(
    () => (sortField ? sortIssues(allIssues, sortField, sortDirection) : allIssues),
    [allIssues, sortField, sortDirection]
  );
  const paged = paginate(sortedIssues, page, PAGE_SIZE);

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          <span className="crumb-divider">/</span>
          <span className="project-crumb">
            <span className="project-key accent" style={projectAccentStyle("ALL")}>ALL</span>
            <span className="project-name">所有项目的 issue</span>
          </span>
        </div>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell">
        <section className="page-heading compact">
          <div>
            <p className="eyebrow">全局视图</p>
            <h1>所有项目的 issue</h1>
            <p className="muted">按最近更新查看全部项目的 issue，可筛选项目、类型与优先级。</p>
          </div>
          <div className="heading-actions">
            <Link className="button ghost small" to="/">返回项目列表</Link>
          </div>
        </section>

        <section className="filter-bar panel" aria-label="全局 issue 筛选">
          <input
            className="filter-search"
            aria-label="搜索所有项目 issue"
            placeholder="搜索标题或编号…"
            value={search}
            onChange={(event) => { setSearch(event.target.value); setPage(1); }}
          />
          <select
            aria-label="按项目筛选"
            value={projectFilter}
            onChange={(event) => { setProjectFilter(event.target.value); setPage(1); }}
          >
            <option value="">全部项目</option>
            {projectKeys.map((key) => <option key={key} value={key}>{key}</option>)}
          </select>
          <select
            aria-label="按类型筛选"
            value={typeFilter}
            onChange={(event) => { setTypeFilter(event.target.value); setPage(1); }}
          >
            <option value="">全部类型</option>
            {ISSUE_TYPES.map((type) => <option key={type} value={type}>{ISSUE_TYPE_LABEL[type]}</option>)}
          </select>
          <select
            aria-label="按优先级筛选"
            value={priorityFilter}
            onChange={(event) => { setPriorityFilter(event.target.value); setPage(1); }}
          >
            <option value="">全部优先级</option>
            {PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_LABEL[priority]}</option>)}
          </select>
        </section>

        {loading ? <p className="muted">正在加载所有项目的 issue…</p> : null}
        {failed ? <p className="form-error">{(failed.error as Error).message}</p> : null}

        <section className="panel all-issues-panel">
          <div className="all-issues-count muted tiny">共 {paged.total} 条</div>
          <table className="all-issues-table">
            <thead>
              <tr>
                <th><button type="button" className={`th-sort${sortField === "project" ? " active" : ""}`} aria-label="按项目排序" onClick={() => toggleSort("project")}>项目<span className="sort-indicator">{sortField === "project" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>
                <th><button type="button" className={`th-sort${sortField === "key" ? " active" : ""}`} aria-label="按编号排序" onClick={() => toggleSort("key")}>编号<span className="sort-indicator">{sortField === "key" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>
                <th><button type="button" className={`th-sort${sortField === "title" ? " active" : ""}`} aria-label="按标题排序" onClick={() => toggleSort("title")}>标题<span className="sort-indicator">{sortField === "title" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>
                <th><button type="button" className={`th-sort${sortField === "type" ? " active" : ""}`} aria-label="按类型排序" onClick={() => toggleSort("type")}>类型<span className="sort-indicator">{sortField === "type" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>
                <th><button type="button" className={`th-sort${sortField === "priority" ? " active" : ""}`} aria-label="按优先级排序" onClick={() => toggleSort("priority")}>优先级<span className="sort-indicator">{sortField === "priority" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>
                <th><button type="button" className={`th-sort${sortField === "column" ? " active" : ""}`} aria-label="按状态排序" onClick={() => toggleSort("column")}>状态<span className="sort-indicator">{sortField === "column" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>
                <th><button type="button" className={`th-sort${sortField === "assignee" ? " active" : ""}`} aria-label="按负责人排序" onClick={() => toggleSort("assignee")}>负责人<span className="sort-indicator">{sortField === "assignee" ? (sortDirection === "asc" ? "↑" : "↓") : "↕"}</span></button></th>
              </tr>
            </thead>
            <tbody>
              {paged.items.map((issue) => (
                <tr key={`${issue.projectKey}-${issue.id}`} onClick={() => window.location.assign(issueDetailPath(issue.key))}>
                  <td><span className="project-key accent" style={projectAccentStyle(issue.projectKey)}>{issue.projectKey}</span></td>
                  <td className="issue-key">{issue.key}</td>
                  <td><Link to={issueDetailPath(issue.key)} onClick={(event) => event.stopPropagation()}>{issue.title}</Link></td>
                  <td><TypeBadge type={issue.type} compact /></td>
                  <td><PriorityBadge priority={issue.priority} compact /></td>
                  <td><span className={`status-chip status-${issue.columnCategory.toLowerCase()}`}>{issue.columnName}</span></td>
                  <td><Avatar user={issue.assignee} size={22} /></td>
                </tr>
              ))}
            </tbody>
          </table>
          {paged.total === 0 && !loading ? <p className="column-empty">没有符合条件的 issue</p> : null}
          {paged.total > PAGE_SIZE ? (
            <nav className="pagination" aria-label="全局 issue 分页">
              <span className="pagination-info muted tiny">第 {paged.start}–{paged.end} 条 / 共 {paged.total} 条</span>
              <div className="pagination-actions">
                <button type="button" className="button ghost small" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>上一页</button>
                {pageNumbers(page, paged.totalPages).map((number, index) =>
                  number === null ? <span key={`gap-${index}`} className="pagination-gap">…</span> : (
                    <button
                      key={number}
                      type="button"
                      className={`button small ${number === page ? "primary" : "ghost"}`}
                      onClick={() => setPage(number)}
                    >{number}</button>
                  )
                )}
                <button type="button" className="button ghost small" disabled={page >= paged.totalPages} onClick={() => setPage((n) => n + 1)}>下一页</button>
              </div>
            </nav>
          ) : null}
        </section>
      </main>
      <ScrollControls />
    </div>
  );
}
