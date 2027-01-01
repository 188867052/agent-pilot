import { useQueries } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { Avatar } from "../components/avatar";
import { PriorityBadge, TypeBadge } from "../components/badges";
import ColumnCustomizer from "../components/column-customizer";
import ExcelIcon from "../components/excel-icon";
import GlobalHeaderCenter from "../components/global-header-center";
import GlobalIssueFilterBar, { type FilterChip } from "../components/global-issue-filter-bar";
import { RelativeTime } from "../components/relative-time";
import ScrollControls from "../components/scroll-controls";
import { SiteSwitcher } from "../components/site-switcher";
import { ListSkeleton } from "../components/skeleton";
import UserBadge from "../components/user-badge";
import { issueDetailPath } from "../hooks/use-open-issue";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { useActiveTab } from "../lib/active-tab";
import { ISSUE_TYPE_LABEL, ISSUE_TYPES, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { downloadIssuesExcel } from "../lib/export-excel";
import {
  DEFAULT_PAGE_SIZE,
  normalizePage,
  normalizePageSize,
  PAGE_SIZE_OPTIONS,
  pageNumbers,
  paginate,
} from "../lib/pagination";
import { projectAccentStyle } from "../lib/project-color";
import { DEFAULT_SORT_DIRECTION, type SortField, sortIssues } from "../lib/sort-issues";
import { useStatsRefreshMs } from "../lib/stats-refresh";
import { resolveDisplayStatusLabel, STATUS_CATEGORIES, useStatusConfig } from "../lib/status-config";
import { ISSUE_COLUMNS, type IssueColumnKey, loadColumnConfig, saveColumnConfig } from "../lib/table-columns";
import type { IssueSummary } from "../lib/types";
import { GLOBAL_LIST_FILTER_BUCKET, readListFilterPrefs, saveListFilterPrefs } from "../lib/ui-settings";

type GlobalIssue = IssueSummary & { projectKey: string };

const PREFERENCE_KEYS = [
  "search",
  "projects",
  "types",
  "priorities",
  "statuses",
  "assignees",
  "unassigned",
  "from",
  "to",
  "dateType",
  "createdDate",
  "sortBy",
  "sortDir",
  "pageSize",
] as const;
/** AP-103: 兼容旧版单值筛选参数，URL 带这些参数时不应被本地偏好覆盖。 */
const LEGACY_FILTER_KEYS = ["project", "type", "priority", "status", "assignee"] as const;

/** AP-253：全局列表筛选偏好按登录用户落库，localStorage 仅作首屏缓存（旧键 jl:global-list-filters 兼容读取）。 */
function readPreferences(): Record<string, string> {
  return readListFilterPrefs(GLOBAL_LIST_FILTER_BUCKET);
}

function writePreferences(params: URLSearchParams) {
  const saved: Record<string, string> = {};
  PREFERENCE_KEYS.forEach((name) => {
    const value = params.get(name);
    if (value) saved[name] = value;
  });
  try {
    saveListFilterPrefs(GLOBAL_LIST_FILTER_BUCKET, saved);
  } catch {
    // 隐私模式下 localStorage 可能不可用；筛选仍然通过 URL 正常工作。
  }
}

function parseValues(params: URLSearchParams, key: string, legacyKey: string): string[] {
  const raw = params.get(key);
  if (raw) return raw.split(",").filter(Boolean);
  const legacy = params.get(legacyKey);
  return legacy ? [legacy] : [];
}

/** AP-89: 首页（未选择项目）的全局 Tab 与全局列表，与项目内列表页能力对齐。 */
export default function AllIssuesPage() {
  const { user, accountEmail, signOut } = useAuth();
  const { data: projects } = useProjects();
  // AP-141: 状态显示文字优先使用设置页配置的文字。
  const statusConfig = useStatusConfig();
  const [params, setParams] = useSearchParams();
  const paramString = params.toString();
  // AP-108: 列表字段显示与顺序可自定义并持久化。
  const [columnConfig, setColumnConfig] = useState(loadColumnConfig);
  useEffect(() => saveColumnConfig(columnConfig), [columnConfig]);
  // AP-253：数据库里的列配置 / 全局筛选偏好加载完成后刷新页面状态。
  useEffect(() => {
    const onLoaded = () => {
      setColumnConfig(loadColumnConfig());
      const current = new URLSearchParams(window.location.search);
      if ([...PREFERENCE_KEYS, ...LEGACY_FILTER_KEYS].some((name) => current.has(name)) || current.has("page")) return;
      const saved = readPreferences();
      const names = Object.keys(saved);
      if (names.length === 0) return;
      const next = new URLSearchParams();
      names.forEach((name) => {
        next.set(name, saved[name]);
      });
      setParams(next, { replace: true });
    };
    window.addEventListener("jl:ui-settings-loaded", onLoaded);
    return () => window.removeEventListener("jl:ui-settings-loaded", onLoaded);
  }, [setParams]);
  const activeColumns = useMemo(
    () => columnConfig.order.filter((key) => columnConfig.visible.includes(key)),
    [columnConfig],
  );
  const renderCell = (key: IssueColumnKey, issue: GlobalIssue) => {
    switch (key) {
      case "project":
        {
          /* AP-122 返工：全局列表中的 AP 项目徽章同样改为与其他项目一致的 Key 文本徽章 */
        }
        return (
          <span className="project-key accent" style={projectAccentStyle(issue.projectKey)}>
            {issue.projectKey}
          </span>
        );
      case "key":
        return issue.key;
      case "title":
        return (
          <Link
            to={issueDetailPath(issue.key)}
            className={issue.columnCategory === "Closed" ? "closed-issue-title" : undefined}
            onClick={(event) => event.stopPropagation()}
          >
            {issue.title}
          </Link>
        );
      case "type":
        return <TypeBadge type={issue.type} compact />;
      case "priority":
        return <PriorityBadge priority={issue.priority} compact />;
      case "column":
        return (
          <span className={`status-chip status-${issue.columnCategory.toLowerCase()}`}>
            {resolveDisplayStatusLabel(statusConfig, issue.columnCategory, issue.columnName)}
          </span>
        );
      case "assignee":
        return <Avatar user={issue.assignee} size={22} />;
      case "points":
        return issue.storyPoints ?? "—";
      case "created":
        // AP-238：时间较短显示相对时间，悬停显示具体时间 tooltip
        return <RelativeTime value={issue.createdAtUtc} />;
      case "updated":
        return <RelativeTime value={issue.updatedAtUtc} />;
      default:
        return null;
    }
  };

  // 偏好保存到浏览器：URL 没有筛选参数时恢复，之后每次变化都回写。
  const restoredRef = useRef(false);
  useEffect(() => {
    const current = new URLSearchParams(paramString);
    if (!restoredRef.current) {
      restoredRef.current = true;
      if (![...PREFERENCE_KEYS, ...LEGACY_FILTER_KEYS].some((name) => current.has(name)) && !current.has("page")) {
        const saved = readPreferences();
        const names = Object.keys(saved);
        if (names.length > 0) {
          const next = new URLSearchParams();
          names.forEach((name) => {
            next.set(name, saved[name]);
          });
          setParams(next, { replace: true });
          return;
        }
      }
    }
    writePreferences(current);
  }, [paramString, setParams]);

  const selectedProjects = parseValues(params, "projects", "project");
  const selectedTypes = parseValues(params, "types", "type");
  const selectedPriorities = parseValues(params, "priorities", "priority");
  const selectedStatuses = parseValues(params, "statuses", "status");
  const selectedAssignees = parseValues(params, "assignees", "assignee");
  const unassignedOnly = params.get("unassigned") === "1";
  // AP-207 打回：仪表盘日期柱状图跳转带 From / To 日期范围筛选（yyyy-MM-dd，UTC 日，含首尾两天）。
  // 兼容旧链接的单日 createdDate 参数。
  const legacyCreatedDate = params.get("createdDate") || "";
  const createdFrom = params.get("from") || legacyCreatedDate;
  const createdTo = params.get("to") || legacyCreatedDate;
  // AP-238：From / To 作用的时间字段，默认创建时间；选择「更新时间」时按 updatedAtUtc 过滤。
  const dateType: "created" | "updated" = params.get("dateType") === "updated" ? "updated" : "created";
  const searchParam = params.get("search") ?? "";
  const [searchText, setSearchText] = useState(searchParam);

  const rawSortBy = params.get("sortBy");
  const sortBy: SortField | null =
    rawSortBy === "project" ||
    rawSortBy === "key" ||
    rawSortBy === "title" ||
    rawSortBy === "type" ||
    rawSortBy === "priority" ||
    rawSortBy === "column" ||
    rawSortBy === "assignee" ||
    rawSortBy === "points" ||
    rawSortBy === "created" ||
    rawSortBy === "updated"
      ? rawSortBy
      : null;
  const sortDir: "asc" | "desc" = params.get("sortDir") === "asc" ? "asc" : "desc";
  const page = normalizePage(params.get("page"));
  const pageSize = normalizePageSize(params.get("pageSize"));

  const projectKeys = useMemo(() => (projects ?? []).map((item) => item.key), [projects]);
  // AP-286: 全局列表不再使用独立的 ["all-issues", key] 缓存；与顶部状态栏共用同一刷新周期与项目查询键，
  // 所有项目的 issue 与状态统计一起刷新，避免列表停留在旧快照（如状态栏显示 2 条待验收而列表为 0 条）。
  const refreshMs = useStatsRefreshMs();
  const active = useActiveTab();
  const results = useQueries({
    queries: projectKeys.map((key) => ({
      queryKey: [...projectQueryKey(key), "issues", "sort=updated"],
      queryFn: () => apiRequest<IssueSummary[]>(`/projects/${key}/issues?sort=updated`),
      enabled: Boolean(key),
      staleTime: 0,
      refetchInterval: active ? refreshMs : false,
      refetchIntervalInBackground: false,
    })),
  });
  const loading = results.some((item) => item.isLoading);
  const failed = results.find((item) => item.isError);

  const allIssues = useMemo(() => {
    const rows: GlobalIssue[] = [];
    results.forEach((result, index) => {
      if (!result.data) return;
      const projectKey = projectKeys[index];
      for (const issue of result.data) rows.push({ ...issue, projectKey });
    });
    return rows.sort((a, b) => String(b.updatedAtUtc).localeCompare(String(a.updatedAtUtc)));
  }, [results, projectKeys]);

  // AP-163: 状态筛选项按工作流顺序展示中文名称（提交值仍为后端 columnName）
  const statusOptions = useMemo(() => {
    const seen = new Map<string, IssueSummary["columnCategory"]>();
    for (const issue of allIssues) {
      if (!seen.has(issue.columnName)) seen.set(issue.columnName, issue.columnCategory);
    }
    return [...seen.entries()].sort(
      (a, b) =>
        STATUS_CATEGORIES.indexOf(a[1]) - STATUS_CATEGORIES.indexOf(b[1]) ||
        resolveDisplayStatusLabel(statusConfig, a[1], a[0]).localeCompare(
          resolveDisplayStatusLabel(statusConfig, b[1], b[0]),
          "zh-CN",
        ),
    );
  }, [allIssues, statusConfig]);
  const assigneeOptions = useMemo(
    () =>
      [
        ...new Set(
          allIssues.map((issue) => issue.assignee?.displayName).filter((name): name is string => Boolean(name)),
        ),
      ].sort((a, b) => a.localeCompare(b, "zh-CN")),
    [allIssues],
  );

  // AP-366：只在按 Enter 或点击「搜索」提交后调用后端搜索，避免逐字输入刷新结果。
  const searchTerm = searchParam.trim();
  const searchResults = useQueries({
    queries: projectKeys.map((key) => ({
      queryKey: [...projectQueryKey(key), "issue-search", searchTerm],
      queryFn: () => apiRequest<IssueSummary[]>(`/projects/${key}/issues?search=${encodeURIComponent(searchTerm)}`),
      enabled: Boolean(key) && Boolean(searchTerm),
      staleTime: 0,
      refetchInterval: active ? refreshMs : false,
      refetchIntervalInBackground: false,
    })),
  });
  const searchMatchIds = useMemo(
    () => new Set(searchResults.flatMap((result) => (result.data ?? []).map((issue) => issue.id))),
    [searchResults],
  );

  const filteredIssues = useMemo(() => {
    const term = searchParam.trim().toLowerCase();
    return allIssues.filter((issue) => {
      if (selectedProjects.length > 0 && !selectedProjects.includes(issue.projectKey)) return false;
      if (selectedTypes.length > 0 && !selectedTypes.includes(issue.type)) return false;
      if (selectedPriorities.length > 0 && !selectedPriorities.includes(issue.priority)) return false;
      if (selectedStatuses.length > 0 && !selectedStatuses.includes(issue.columnName)) return false;
      if (
        selectedAssignees.length > 0 &&
        !(issue.assignee?.displayName && selectedAssignees.includes(issue.assignee.displayName))
      )
        return false;
      if (unassignedOnly && issue.assignee) return false;
      const timeDay = String(dateType === "updated" ? issue.updatedAtUtc : issue.createdAtUtc).slice(0, 10);
      if (createdFrom && timeDay < createdFrom) return false;
      if (createdTo && timeDay > createdTo) return false;
      if (term) {
        const basic = `${issue.key} ${issue.title} ${issue.projectKey}`.toLowerCase().includes(term);
        if (!basic && !searchMatchIds.has(issue.id)) return false;
      }
      return true;
    });
  }, [
    allIssues,
    selectedProjects,
    selectedTypes,
    selectedPriorities,
    selectedStatuses,
    selectedAssignees,
    unassignedOnly,
    createdFrom,
    createdTo,
    dateType,
    searchParam,
    searchMatchIds,
  ]);

  const sortedIssues = useMemo(
    () => (sortBy ? sortIssues(filteredIssues, sortBy, sortDir) : filteredIssues),
    [filteredIssues, sortBy, sortDir],
  );
  const paged = paginate(sortedIssues, page, pageSize);

  const setParam = (key: string, value?: string | number | null) => {
    const next = new URLSearchParams(params);
    if (value === undefined || value === null || value === "") next.delete(key);
    else next.set(key, String(value));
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

  const toggleSort = (field: SortField) => {
    const next = new URLSearchParams(params);
    if (sortBy === field) next.set("sortDir", sortDir === "asc" ? "desc" : "asc");
    else {
      next.set("sortBy", field);
      next.set("sortDir", DEFAULT_SORT_DIRECTION[field]);
    }
    next.delete("page");
    setParams(next, { replace: true });
  };

  const sortIndicator = (field: SortField): string => (sortBy !== field ? "↕" : sortDir === "asc" ? "↑" : "↓");

  // URL 中的搜索词变化（提交、清空筛选或移除关键字 chip）时同步回输入框。
  useEffect(() => setSearchText(searchParam), [searchParam]);
  const submitSearch = () => setParam("search", searchText.trim() || null);

  const activeFilterCount = [
    selectedProjects.length,
    selectedTypes.length,
    selectedPriorities.length,
    selectedStatuses.length,
    selectedAssignees.length,
    unassignedOnly ? 1 : 0,
    createdFrom ? 1 : 0,
    createdTo ? 1 : 0,
    dateType === "updated" ? 1 : 0,
    searchParam ? 1 : 0,
  ].reduce((sum, count) => sum + count, 0);

  // AP-302：已选条件以可单个移除的 chip 展示（窄屏折叠时仍能看清当前筛选）。
  const setDateParam = (key: "from" | "to", value: string) => {
    const next = new URLSearchParams(params);
    next.delete("createdDate");
    if (value) next.set(key, value);
    else next.delete(key);
    next.delete("page");
    setParams(next, { replace: true });
  };
  // AP-366：状态筛选已在「状态」下拉中显示，不再额外渲染「状态：xxx」chip。
  const filterChips: FilterChip[] = [
    ...(searchParam
      ? [
          {
            key: "search",
            label: `关键字：${searchParam}`,
            onRemove: () => {
              setSearchText("");
              setParam("search", null);
            },
          },
        ]
      : []),
    ...selectedProjects.map((value) => ({
      key: `project-${value}`,
      label: `项目：${value}`,
      onRemove: () =>
        setMultiParam(
          "projects",
          "project",
          selectedProjects.filter((item) => item !== value),
        ),
    })),
    ...selectedAssignees.map((value) => ({
      key: `assignee-${value}`,
      label: `负责人：${value}`,
      onRemove: () =>
        setMultiParam(
          "assignees",
          "assignee",
          selectedAssignees.filter((item) => item !== value),
        ),
    })),
    ...selectedTypes.map((value) => ({
      key: `type-${value}`,
      label: `类型：${ISSUE_TYPE_LABEL[value as keyof typeof ISSUE_TYPE_LABEL] ?? value}`,
      onRemove: () =>
        setMultiParam(
          "types",
          "type",
          selectedTypes.filter((item) => item !== value),
        ),
    })),
    ...selectedPriorities.map((value) => ({
      key: `priority-${value}`,
      label: `优先级：${PRIORITY_LABEL[value as keyof typeof PRIORITY_LABEL] ?? value}`,
      onRemove: () =>
        setMultiParam(
          "priorities",
          "priority",
          selectedPriorities.filter((item) => item !== value),
        ),
    })),
    ...(unassignedOnly
      ? [{ key: "unassigned", label: "仅看未分配", onRemove: () => setParam("unassigned", null) }]
      : []),
    ...(dateType === "updated"
      ? [{ key: "dateType", label: "时间字段：更新时间", onRemove: () => setParam("dateType", null) }]
      : []),
    ...(createdFrom
      ? [{ key: "from", label: `开始日期：${createdFrom}`, onRemove: () => setDateParam("from", "") }]
      : []),
    ...(createdTo ? [{ key: "to", label: `结束日期：${createdTo}`, onRemove: () => setDateParam("to", "") }] : []),
  ];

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
            <h1>所有项目的 issue</h1>
            <p className="muted">
              {loading ? "查询中…" : `${filteredIssues.length} 条结果`}
              {activeFilterCount > 0 ? ` · ${activeFilterCount} 个筛选条件` : ""}
            </p>
          </div>
          <div className="heading-actions">
            <ColumnCustomizer value={columnConfig} onChange={setColumnConfig} />
            <button
              type="button"
              className="button ghost small"
              aria-label="导出 Excel"
              disabled={filteredIssues.length === 0}
              title="导出当前筛选结果为 Excel 文件"
              onClick={() => void downloadIssuesExcel(sortedIssues, "ALL")}
            >
              导出 <ExcelIcon />
            </button>
            <Link className="button ghost small" to="/">
              返回项目列表
            </Link>
          </div>
        </section>

        <GlobalIssueFilterBar
          searchText={searchText}
          onSearchChange={setSearchText}
          onSearchSubmit={submitSearch}
          projectKeys={projectKeys}
          statusOptions={statusOptions.map(([name, category]) => ({
            value: name,
            label: resolveDisplayStatusLabel(statusConfig, category, name),
          }))}
          assigneeOptions={assigneeOptions}
          typeOptions={ISSUE_TYPES.map((type) => ({ value: type, label: ISSUE_TYPE_LABEL[type] }))}
          priorityOptions={PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABEL[priority] }))}
          selectedProjects={selectedProjects}
          onProjectsChange={(values) => setMultiParam("projects", "project", values)}
          selectedStatuses={selectedStatuses}
          onStatusesChange={(values) => setMultiParam("statuses", "status", values)}
          selectedAssignees={selectedAssignees}
          onAssigneesChange={(values) => setMultiParam("assignees", "assignee", values)}
          selectedTypes={selectedTypes}
          onTypesChange={(values) => setMultiParam("types", "type", values)}
          selectedPriorities={selectedPriorities}
          onPrioritiesChange={(values) => setMultiParam("priorities", "priority", values)}
          unassignedOnly={unassignedOnly}
          onUnassignedChange={(value) => setParam("unassigned", value ? "1" : null)}
          dateType={dateType}
          onDateTypeChange={(value) => setParam("dateType", value === "updated" ? "updated" : null)}
          createdFrom={createdFrom}
          createdTo={createdTo}
          onFromChange={(value) => setDateParam("from", value)}
          onToChange={(value) => setDateParam("to", value)}
          activeFilterCount={activeFilterCount}
          chips={filterChips}
          onClear={() => {
            setSearchText("");
            setParams(new URLSearchParams(), { replace: true });
          }}
        />

        {loading ? (
          <div className="panel skeleton-panel">
            <ListSkeleton />
          </div>
        ) : null}
        {failed ? <p className="form-error">{(failed.error as Error).message}</p> : null}

        <section className="panel all-issues-panel">
          <div className="all-issues-count muted tiny">共 {paged.total} 条</div>
          <table className="all-issues-table">
            <thead>
              <tr>
                {activeColumns.map((key) => {
                  const def = ISSUE_COLUMNS.find((column) => column.key === key);
                  if (!def) return null;
                  return (
                    <th
                      key={key}
                      aria-sort={sortBy === key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    >
                      <button
                        type="button"
                        className={`th-sort${sortBy === key ? " active" : ""}`}
                        aria-label={`按${def.label}排序`}
                        onClick={() => toggleSort(key as SortField)}
                      >
                        {def.label}
                        <span className="sort-indicator">{sortIndicator(key as SortField)}</span>
                      </button>
                    </th>
                  );
                })}
                <th className="col-boolean">自动 Merge</th>
                <th className="col-boolean">Hotfix</th>
              </tr>
            </thead>
            <tbody>
              {paged.items.map((issue) => (
                <tr
                  key={`${issue.projectKey}-${issue.id}`}
                  onClick={() => window.location.assign(issueDetailPath(issue.key))}
                >
                  {activeColumns.map((key) => (
                    <td key={key} className={key === "key" ? "issue-key" : undefined}>
                      {renderCell(key, issue)}
                    </td>
                  ))}
                  <td className="col-boolean">
                    <span className={`boolean-chip ${issue.autoExecute ? "yes" : "no"}`}>
                      {issue.autoExecute ? "是" : "否"}
                    </span>
                  </td>
                  <td className="col-boolean">
                    <span className={`boolean-chip ${issue.isHotfix ? "hotfix" : "no"}`}>
                      {issue.isHotfix ? "是" : "否"}
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {paged.total === 0 && !loading ? <p className="column-empty">没有符合条件的 issue</p> : null}
          {paged.total > 0 ? (
            <nav className="pagination" aria-label="全局 issue 分页">
              <span className="pagination-info muted tiny">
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
                    <span key={`gap-${index}`} className="pagination-gap">
                      …
                    </span>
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
                  ),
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
                    aria-label="每页条数"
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
                      <option key={size} value={size}>
                        {size} 条
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </nav>
          ) : null}
        </section>
      </main>
      <ScrollControls />
    </div>
  );
}
