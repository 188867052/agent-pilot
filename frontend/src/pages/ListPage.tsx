import { useEffect, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useOpenIssue } from "../hooks/use-open-issue";
import { useIssues, useProject, useSprints } from "../hooks/use-project-data";
import { ISSUE_TYPES, ISSUE_TYPE_LABEL, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { formatMonthDay, formatRelative } from "../lib/format";
import { downloadIssuesExcel } from "../lib/export-excel";
import {
  DEFAULT_PAGE_SIZE,
  PAGE_SIZE_OPTIONS,
  normalizePage,
  normalizePageSize,
  pageNumbers,
  paginate
} from "../lib/pagination";
import type { IssueFilters, IssuePriority, IssueType } from "../lib/types";
import IssueCreateDialog from "../components/issue-create-dialog";
import { Avatar } from "../components/avatar";
import { PriorityBadge, StatusChip, TypeBadge } from "../components/badges";

const SORT_OPTIONS = [
  { value: "", label: "按看板顺序" },
  { value: "updated", label: "最近更新" },
  { value: "created", label: "最近创建" },
  { value: "priority", label: "优先级从高到低" }
];

export default function ListPage() {
  const { projectKey = "" } = useParams();
  const openIssue = useOpenIssue();
  const { data: project } = useProject(projectKey);
  const { data: sprints } = useSprints(projectKey);

  const [params, setParams] = useSearchParams();
  const filters: IssueFilters = {
    search: params.get("search") ?? undefined,
    type: (params.get("type") as IssueType) || undefined,
    priority: (params.get("priority") as IssuePriority) || undefined,
    columnId: params.get("columnId") ? Number(params.get("columnId")) : undefined,
    sprintId: params.get("sprintId") ? Number(params.get("sprintId")) : undefined,
    assigneeId: params.get("assigneeId") ? Number(params.get("assigneeId")) : undefined,
    unassigned: params.get("unassigned") === "1" ? true : undefined,
    backlog: params.get("backlog") === "1" ? true : undefined,
    sort: params.get("sort") ?? undefined
  };

  const { data: issues, isLoading, error } = useIssues(projectKey, filters);
  const [searchText, setSearchText] = useState(filters.search ?? "");
  const [creating, setCreating] = useState(false);

  const page = normalizePage(params.get("page"));
  const pageSize = normalizePageSize(params.get("pageSize"));
  // 客户端分页：接口仍一次返回全部筛选结果，这里只切片展示；导出 Excel 仍用全量 issues。
  const paged = paginate(issues ?? [], page, pageSize);

  const setParam = (key: string, value?: string | number | null) => {
    const next = new URLSearchParams(params);
    if (value === undefined || value === null || value === "") next.delete(key);
    else next.set(key, String(value));
    // 改动任何筛选条件后回到第一页，避免停在不存在的页码上。
    if (key !== "page" && key !== "pageSize") next.delete("page");
    setParams(next, { replace: true });
  };

  // 搜索输入做 300ms 防抖后再写回 URL，避免每敲一个字就多一次请求。
  const searchParam = filters.search ?? "";
  useEffect(() => {
    if (searchText.trim() === searchParam) return undefined;
    const timer = window.setTimeout(() => setParam("search", searchText.trim() || null), 300);
    return () => window.clearTimeout(timer);
  }, [searchText, searchParam]);

  const activeFilterCount = Object.values(filters).filter((value) => value !== undefined && value !== "").length;
  const canWrite = Boolean(project) && project!.myRole !== "Viewer";

  return (
    <div className="list-page">
      <section className="page-heading compact">
        <div>
          <p className="eyebrow">列表</p>
          <h1>问题列表</h1>
          <p className="muted">
            {isLoading ? "查询中…" : `${issues?.length ?? 0} 条结果`}
            {activeFilterCount > 0 ? ` · ${activeFilterCount} 个筛选条件` : ""}
          </p>
        </div>
        <div className="heading-actions">
          <button
            type="button"
            className="button"
            disabled={isLoading || !issues || issues.length === 0}
            title="导出当前筛选结果为 Excel 文件"
            onClick={() => issues && downloadIssuesExcel(issues, projectKey)}
          >
            导出 Excel
          </button>
          {canWrite ? (
            <button type="button" className="button primary" onClick={() => setCreating(true)}>
              新建问题
            </button>
          ) : null}
        </div>
      </section>

      <section className="filter-bar panel">
        <input
          className="filter-search"
          placeholder="搜索标题或描述…"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
        />
        <select value={filters.type ?? ""} onChange={(event) => setParam("type", event.target.value)}>
          <option value="">全部类型</option>
          {ISSUE_TYPES.map((type) => (
            <option key={type} value={type}>
              {ISSUE_TYPE_LABEL[type]}
            </option>
          ))}
        </select>
        <select value={filters.priority ?? ""} onChange={(event) => setParam("priority", event.target.value)}>
          <option value="">全部优先级</option>
          {PRIORITIES.map((priority) => (
            <option key={priority} value={priority}>
              {PRIORITY_LABEL[priority]}
            </option>
          ))}
        </select>
        <select value={filters.columnId ?? ""} onChange={(event) => setParam("columnId", event.target.value)}>
          <option value="">全部状态</option>
          {project?.columns.map((column) => (
            <option key={column.id} value={column.id}>
              {column.name}
            </option>
          ))}
        </select>
        <select value={filters.sprintId ?? ""} onChange={(event) => setParam("sprintId", event.target.value)}>
          <option value="">全部迭代</option>
          {sprints?.map((sprint) => (
            <option key={sprint.id} value={sprint.id}>
              {sprint.name}
            </option>
          ))}
        </select>
        <select value={filters.assigneeId ?? ""} onChange={(event) => setParam("assigneeId", event.target.value)}>
          <option value="">全部负责人</option>
          {project?.members.map((member) => (
            <option key={member.user.id} value={member.user.id}>
              {member.user.displayName}
            </option>
          ))}
        </select>
        <select value={filters.sort ?? ""} onChange={(event) => setParam("sort", event.target.value)}>
          {SORT_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={Boolean(filters.unassigned)}
            onChange={(event) => setParam("unassigned", event.target.checked ? "1" : null)}
          />
          仅看未分配
        </label>
        <label className="checkbox">
          <input
            type="checkbox"
            checked={Boolean(filters.backlog)}
            onChange={(event) => setParam("backlog", event.target.checked ? "1" : null)}
          />
          仅看 Backlog
        </label>
        <button type="button" className="button ghost small" onClick={() => setParams(new URLSearchParams(), { replace: true })}>
          清空筛选
        </button>
      </section>

      {error ? <p className="form-error">{(error as Error).message}</p> : null}

      <div className="table-wrap panel">
        <table className="issue-table">
          <thead>
            <tr>
              <th className="col-key">编号</th>
              <th>标题</th>
              <th className="col-status">状态</th>
              <th className="col-priority">优先级</th>
              <th className="col-assignee">负责人</th>
              <th className="col-points">点</th>
              <th className="col-updated">更新</th>
            </tr>
          </thead>
          <tbody>
            {paged.items.map((issue) => (
              <tr key={issue.id} onClick={() => openIssue(issue.key)}>
                <td className="col-key">
                  <span className="issue-key">{issue.key}</span>
                </td>
                <td>
                  <div className="table-title">
                    <TypeBadge type={issue.type} compact />
                    <span>{issue.title}</span>
                    {issue.dueDate ? <span className="muted tiny">· 截止 {formatMonthDay(issue.dueDate)}</span> : null}
                  </div>
                </td>
                <td>
                  <StatusChip name={issue.columnName} category={issue.columnCategory} />
                </td>
                <td>
                  <PriorityBadge priority={issue.priority} />
                </td>
                <td>
                  <span className="current-user">
                    <Avatar user={issue.assignee} size={20} />
                    <span className="tiny">{issue.assignee?.displayName ?? "未分配"}</span>
                  </span>
                </td>
                <td className="col-points">{issue.storyPoints ?? "—"}</td>
                <td className="col-updated muted tiny">{formatRelative(issue.updatedAtUtc)}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!isLoading && paged.total === 0 ? <p className="empty-row">没有符合条件的问题，试试放宽筛选。</p> : null}
      </div>

      {paged.total > 0 ? (
        <nav className="pagination panel" aria-label="分页">
          <span className="pagination-info muted">
            第 {paged.start}–{paged.end} 条 / 共 {paged.total} 条
          </span>
          <div className="pagination-actions">
            <button
              type="button"
              className="button ghost small"
              disabled={paged.page <= 1}
              onClick={() => setParam("page", paged.page - 1)}
            >
              上一页
            </button>
            {pageNumbers(paged.page, paged.totalPages).map((number, index) =>
              number === null ? (
                <span key={`gap-${index}`} className="pagination-gap">…</span>
              ) : (
                <button
                  key={number}
                  type="button"
                  className={`button small ${number === paged.page ? "primary" : "ghost"}`}
                  aria-current={number === paged.page ? "page" : undefined}
                  onClick={() => setParam("page", number)}
                >
                  {number}
                </button>
              )
            )}
            <button
              type="button"
              className="button ghost small"
              disabled={paged.page >= paged.totalPages}
              onClick={() => setParam("page", paged.page + 1)}
            >
              下一页
            </button>
            <label className="pagination-size">
              每页
              <select
                value={pageSize}
                onChange={(event) => {
                  const next = new URLSearchParams(params);
                  const size = Number(event.target.value);
                  if (size === DEFAULT_PAGE_SIZE) next.delete("pageSize");
                  else next.set("pageSize", String(size));
                  next.delete("page");
                  setParams(next, { replace: true });
                }}
              >
                {PAGE_SIZE_OPTIONS.map((size) => (
                  <option key={size} value={size}>{size} 条</option>
                ))}
              </select>
            </label>
          </div>
        </nav>
      ) : null}

      {creating ? (
        <IssueCreateDialog
          projectKey={projectKey}
          columns={project?.columns ?? []}
          sprints={sprints ?? []}
          members={project?.members ?? []}
          onClose={() => setCreating(false)}
          onCreated={(issue) => openIssue(issue.key)}
        />
      ) : null}
    </div>
  );
}
