import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useOpenIssue } from "../hooks/use-open-issue";
import { useIssues, useProject, useRefreshProject, useSprints } from "../hooks/use-project-data";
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
import {
  DEFAULT_SORT_DIRECTION,
  sortIssues,
  type SortField
} from "../lib/sort-issues";
import type { IssueFilters, IssuePriority, IssueType } from "../lib/types";
import IssueCreateDialog from "../components/issue-create-dialog";
import ExcelIcon from "../components/excel-icon";
import { Avatar } from "../components/avatar";
import { PriorityBadge, StatusChip, TypeBadge } from "../components/badges";
import MultiSelect from "../components/multi-select";

const SORT_OPTIONS = [
  { value: "", label: "按看板顺序" },
  { value: "updated", label: "最近更新" },
  { value: "created", label: "最近创建" },
  { value: "priority", label: "优先级从高到低" }
];

const PREFERENCE_KEYS = [
  "search", "types", "priorities", "columnIds", "sprintIds", "assigneeIds",
  "unassigned", "backlog", "sort", "sortBy", "sortDir", "pageSize"
] as const;

const preferenceKey = (projectKey: string) => `jl:list-filters:${projectKey}`;

function readPreferences(key: string): Record<string, string> {
  try {
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? JSON.parse(raw) : null;
    if (!parsed || typeof parsed !== "object") return {};
    const result: Record<string, string> = {};
    Object.entries(parsed).forEach(([name, value]) => {
      if (typeof value === "string") result[name] = value;
    });
    return result;
  } catch {
    return {};
  }
}

function writePreferences(key: string, params: URLSearchParams) {
  const saved: Record<string, string> = {};
  PREFERENCE_KEYS.forEach((name) => {
    const value = params.get(name);
    if (value) saved[name] = value;
  });
  try {
    window.localStorage.setItem(key, JSON.stringify(saved));
  } catch {
    // 隐私模式下 localStorage 可能不可用；筛选仍然通过 URL 正常工作。
  }
}

function parseValues(params: URLSearchParams, multiKey: string, legacyKey: string): string[] {
  const raw = params.get(multiKey);
  if (raw) return raw.split(",").filter(Boolean);
  const legacy = params.get(legacyKey);
  return legacy ? [legacy] : [];
}

export default function ListPage() {
  const { projectKey = "" } = useParams();
  const openIssue = useOpenIssue();
  const { data: project } = useProject(projectKey);
  const { data: sprints } = useSprints(projectKey);

  const [params, setParams] = useSearchParams();
  const paramString = params.toString();
  const filters: IssueFilters = {
    search: params.get("search") ?? undefined,
    type: (params.get("type") as IssueType) || undefined,
    priority: (params.get("priority") as IssuePriority) || undefined,
    columnId: params.get("columnId") ? Number(params.get("columnId")) : undefined,
    sprintId: params.get("sprintId") ? Number(params.get("sprintId")) : undefined,
    assigneeId: params.get("assigneeId") ? Number(params.get("assigneeId")) : undefined,
    types: params.get("types") || undefined,
    priorities: params.get("priorities") || undefined,
    columnIds: params.get("columnIds") || undefined,
    sprintIds: params.get("sprintIds") || undefined,
    assigneeIds: params.get("assigneeIds") || undefined,
    unassigned: params.get("unassigned") === "1" ? true : undefined,
    backlog: params.get("backlog") === "1" ? true : undefined,
    sort: params.get("sort") ?? undefined
  };

  const selectedTypes = parseValues(params, "types", "type");
  const selectedPriorities = parseValues(params, "priorities", "priority");
  const selectedColumns = parseValues(params, "columnIds", "columnId");
  const selectedSprints = parseValues(params, "sprintIds", "sprintId");
  const selectedAssignees = parseValues(params, "assigneeIds", "assigneeId");

  // 偏好按项目保存到浏览器：URL 没有筛选参数时恢复，之后每次变化都回写。
  const prefProjectRef = useRef("");
  useEffect(() => {
    if (!projectKey) return;
    const key = preferenceKey(projectKey);
    const current = new URLSearchParams(paramString);
    if (prefProjectRef.current !== projectKey) {
      prefProjectRef.current = projectKey;
      if (!PREFERENCE_KEYS.some((name) => current.has(name))) {
        const saved = readPreferences(key);
        const names = Object.keys(saved);
        if (names.length > 0) {
          const next = new URLSearchParams();
          names.forEach((name) => next.set(name, saved[name]));
          setParams(next, { replace: true });
          return;
        }
      }
    }
    writePreferences(key, current);
  }, [paramString, projectKey, setParams]);

  const { data: issues, isLoading, error } = useIssues(projectKey, filters);
  const [searchText, setSearchText] = useState(filters.search ?? "");
  const [creating, setCreating] = useState(false);
  const [selectedIssueIds, setSelectedIssueIds] = useState<Set<number>>(new Set());
  const [targetColumnId, setTargetColumnId] = useState("");

  const page = normalizePage(params.get("page"));
  const pageSize = normalizePageSize(params.get("pageSize"));

  // 列排序状态写入 URL，可分享/刷新保留；与筛选和分页共存，排序后再切片分页。
  const rawSortBy = params.get("sortBy");
  const sortBy: SortField | null =
    rawSortBy === "key" || rawSortBy === "title" || rawSortBy === "column" ||
    rawSortBy === "priority" || rawSortBy === "assignee" || rawSortBy === "points" ||
    rawSortBy === "updated"
      ? rawSortBy
      : null;
  const sortDir: "asc" | "desc" = params.get("sortDir") === "asc" ? "asc" : "desc";
  const sorted = useMemo(() => sortIssues(issues ?? [], sortBy, sortDir), [issues, sortBy, sortDir]);
  // 客户端分页：接口仍一次返回全部筛选结果，这里只切片展示；导出 Excel 仍用全量 issues。
  const paged = paginate(sorted, page, pageSize);

  const setParam = (key: string, value?: string | number | null) => {
    const next = new URLSearchParams(params);
    if (value === undefined || value === null || value === "") next.delete(key);
    else next.set(key, String(value));
    // 改动任何筛选条件后回到第一页，避免停在不存在的页码上。
    if (key !== "page" && key !== "pageSize") next.delete("page");
    setParams(next, { replace: true });
  };

  const setMultiParam = (key: string, legacyKey: string, values: string[]) => {
    const next = new URLSearchParams(params);
    next.delete(legacyKey);
    if (values.length > 0) next.set(key, values.join(","));
    else next.delete(key);
    next.delete("page");
    setParams(next, { replace: true });
  };

  // 点击表头：同一列切换升/降序，换列则用该列的默认方向；与旧的下拉排序互斥。
  const toggleSort = (field: SortField) => {
    const next = new URLSearchParams(params);
    if (sortBy === field) {
      next.set("sortDir", sortDir === "asc" ? "desc" : "asc");
    } else {
      next.set("sortBy", field);
      next.set("sortDir", DEFAULT_SORT_DIRECTION[field]);
    }
    next.delete("sort");
    next.delete("page");
    setParams(next, { replace: true });
  };

  const sortIndicator = (field: SortField): string => {
    if (sortBy !== field) return "↕";
    return sortDir === "asc" ? "↑" : "↓";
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
  const refreshProject = useRefreshProject(projectKey);
  const pageIssueIds = paged.items.map((issue) => issue.id);
  const allPageSelected = pageIssueIds.length > 0 && pageIssueIds.every((id) => selectedIssueIds.has(id));
  const somePageSelected = pageIssueIds.some((id) => selectedIssueIds.has(id));

  useEffect(() => {
    setSelectedIssueIds(new Set());
    setTargetColumnId("");
  }, [projectKey]);

  const bulkUpdate = useMutation({
    mutationFn: async ({ issueIds, columnId }: { issueIds: number[]; columnId: number }) => {
      for (const issueId of issueIds) {
        await apiRequest(`/issues/${issueId}/move`, {
          method: "POST",
          body: JSON.stringify({ columnId, beforeIssueId: null })
        });
      }
      return issueIds.length;
    },
    onSuccess: () => {
      setSelectedIssueIds(new Set());
      setTargetColumnId("");
    },
    onSettled: () => refreshProject()
  });

  const toggleIssue = (issueId: number, selected: boolean) => {
    setSelectedIssueIds((current) => {
      const next = new Set(current);
      if (selected) next.add(issueId);
      else next.delete(issueId);
      return next;
    });
  };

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
            className="button ghost small"
            aria-label="导出 Excel"
            disabled={isLoading || !issues || issues.length === 0}
            title="导出当前筛选结果为 Excel 文件"
            onClick={() => issues && void downloadIssuesExcel(issues, projectKey)}
          >
            导出 <ExcelIcon />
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
          placeholder="搜索标题、描述或评论…"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
        />
        <MultiSelect
          label="类型"
          options={ISSUE_TYPES.map((type) => ({ value: type, label: ISSUE_TYPE_LABEL[type] }))}
          selected={selectedTypes}
          onChange={(values) => setMultiParam("types", "type", values)}
        />
        <MultiSelect
          label="优先级"
          options={PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABEL[priority] }))}
          selected={selectedPriorities}
          onChange={(values) => setMultiParam("priorities", "priority", values)}
        />
        <MultiSelect
          label="状态"
          options={(project?.columns ?? []).map((column) => ({ value: String(column.id), label: column.name }))}
          selected={selectedColumns}
          onChange={(values) => setMultiParam("columnIds", "columnId", values)}
        />
        <span className="filter-pagination-info muted">
          第 {paged.start}–{paged.end} 条 / 共 {paged.total} 条
        </span>
        <MultiSelect
          label="迭代"
          options={(sprints ?? []).map((sprint) => ({ value: String(sprint.id), label: sprint.name }))}
          selected={selectedSprints}
          onChange={(values) => setMultiParam("sprintIds", "sprintId", values)}
        />
        <MultiSelect
          label="负责人"
          options={(project?.members ?? []).map((member) => ({ value: String(member.user.id), label: member.user.displayName }))}
          selected={selectedAssignees}
          onChange={(values) => setMultiParam("assigneeIds", "assigneeId", values)}
        />
        <select
          value={filters.sort ?? ""}
          onChange={(event) => {
            const next = new URLSearchParams(params);
            if (event.target.value) next.set("sort", event.target.value);
            else next.delete("sort");
            next.delete("sortBy");
            next.delete("sortDir");
            next.delete("page");
            setParams(next, { replace: true });
          }}
        >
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
      {bulkUpdate.isError ? <p className="form-error">{(bulkUpdate.error as Error).message}</p> : null}
      {bulkUpdate.isSuccess ? <p className="form-success" role="status">已批量更新 {bulkUpdate.data} 个问题的状态</p> : null}

      {canWrite && selectedIssueIds.size > 0 ? (
        <section className="bulk-status-bar panel" aria-label="批量更新状态">
          <strong>已选 {selectedIssueIds.size} 项</strong>
          <label>
            <span className="muted">目标状态</span>
            <select
              aria-label="批量目标状态"
              value={targetColumnId}
              disabled={bulkUpdate.isPending}
              onChange={(event) => setTargetColumnId(event.target.value)}
            >
              <option value="">选择目标状态</option>
              {(project?.columns ?? []).map((column) => (
                <option key={column.id} value={column.id}>{column.name}</option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button primary small"
            disabled={!targetColumnId || bulkUpdate.isPending}
            onClick={() => bulkUpdate.mutate({ issueIds: [...selectedIssueIds], columnId: Number(targetColumnId) })}
          >
            {bulkUpdate.isPending ? "更新中…" : "批量更新状态"}
          </button>
          <button
            type="button"
            className="button ghost small"
            disabled={bulkUpdate.isPending}
            onClick={() => setSelectedIssueIds(new Set())}
          >
            取消选择
          </button>
        </section>
      ) : null}

      <div className="table-wrap panel">
        <table className="issue-table">
          <thead>
            <tr>
              <th className="col-key">
                <div className="issue-key-control">
                  <input
                    type="checkbox"
                    aria-label="选择本页全部问题"
                    checked={allPageSelected}
                    disabled={!canWrite || pageIssueIds.length === 0 || bulkUpdate.isPending}
                    ref={(input) => {
                      if (input) input.indeterminate = somePageSelected && !allPageSelected;
                    }}
                    onChange={(event) => {
                      setSelectedIssueIds((current) => {
                        const next = new Set(current);
                        pageIssueIds.forEach((id) => {
                          if (event.target.checked) next.add(id);
                          else next.delete(id);
                        });
                        return next;
                      });
                    }}
                  />
                  <button type="button" className={`th-sort ${sortBy === "key" ? "active" : ""}`} onClick={() => toggleSort("key")}>
                    编号 <span aria-hidden="true">{sortIndicator("key")}</span>
                  </button>
                </div>
              </th>
              <th>
                <button type="button" className={`th-sort ${sortBy === "title" ? "active" : ""}`} onClick={() => toggleSort("title")}>
                  标题 <span aria-hidden="true">{sortIndicator("title")}</span>
                </button>
              </th>
              <th className="col-status">
                <button type="button" className={`th-sort ${sortBy === "column" ? "active" : ""}`} onClick={() => toggleSort("column")}>
                  状态 <span aria-hidden="true">{sortIndicator("column")}</span>
                </button>
              </th>
              <th className="col-priority">
                <button type="button" className={`th-sort ${sortBy === "priority" ? "active" : ""}`} onClick={() => toggleSort("priority")}>
                  优先级 <span aria-hidden="true">{sortIndicator("priority")}</span>
                </button>
              </th>
              <th className="col-assignee">
                <button type="button" className={`th-sort ${sortBy === "assignee" ? "active" : ""}`} onClick={() => toggleSort("assignee")}>
                  负责人 <span aria-hidden="true">{sortIndicator("assignee")}</span>
                </button>
              </th>
              <th className="col-points">
                <button type="button" className={`th-sort ${sortBy === "points" ? "active" : ""}`} onClick={() => toggleSort("points")}>
                  点 <span aria-hidden="true">{sortIndicator("points")}</span>
                </button>
              </th>
              <th className="col-updated">
                <button type="button" className={`th-sort ${sortBy === "updated" ? "active" : ""}`} onClick={() => toggleSort("updated")}>
                  更新 <span aria-hidden="true">{sortIndicator("updated")}</span>
                </button>
              </th>
            </tr>
          </thead>
          <tbody>
            {paged.items.map((issue) => (
              <tr
                key={issue.id}
                className={selectedIssueIds.has(issue.id) ? "issue-selected" : undefined}
                onClick={() => openIssue(issue.key)}
              >
                <td className="col-key">
                  <div className="issue-key-control">
                    <input
                      type="checkbox"
                      aria-label={`选择 ${issue.key}`}
                      checked={selectedIssueIds.has(issue.id)}
                      disabled={!canWrite || bulkUpdate.isPending}
                      onClick={(event) => event.stopPropagation()}
                      onChange={(event) => toggleIssue(issue.id, event.target.checked)}
                    />
                    <span className="issue-key">{issue.key}</span>
                  </div>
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
