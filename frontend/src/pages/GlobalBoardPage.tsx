import { useMutation, useQueries, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { Avatar } from "../components/avatar";
import { PriorityBadge, TypeBadge } from "../components/badges";
import BoardColumnSettings from "../components/board-column-settings";
import GlobalHeaderCenter from "../components/global-header-center";
import MultiSelect from "../components/multi-select";
import ScrollControls from "../components/scroll-controls";
import { SiteSwitcher } from "../components/site-switcher";
import { BoardSkeleton } from "../components/skeleton";
import UserBadge from "../components/user-badge";
import { useBoardPageSize } from "../hooks/use-board-page-size";
import { useOpenIssue } from "../hooks/use-open-issue";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { useBoardColumnPageSize } from "../lib/board-column-pagination";
import { isBoardColumnVisible, useBoardColumnsConfig } from "../lib/board-columns";
import { ISSUE_TYPE_LABEL, ISSUE_TYPES, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { formatMonthDay, formatRelative } from "../lib/format";
import { paginate } from "../lib/pagination";
import { projectAccentStyle } from "../lib/project-color";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { ColumnCategory, IssueSummary, ProjectDetail } from "../lib/types";

type GlobalIssue = IssueSummary & { projectKey: string };

const STATUS_COLUMNS: { category: ColumnCategory; name: string }[] = [
  { category: "Draft", name: "Draft" },
  { category: "Todo", name: "Todo" },
  { category: "InProgress", name: "In Progress" },
  { category: "WaitingReply", name: "Waiting Reply" },
  { category: "PendingRelease", name: "Pending Release" },
  { category: "Testing", name: "Testing" },
  { category: "PendingReview", name: "Pending Verification" },
  { category: "Closed", name: "Closed" },
];

/** AP-129 / AP-137: 全部项目看板，与项目内看板一致的分页、拖拽与卡片元素。 */
export default function GlobalBoardPage() {
  const { user, accountEmail, signOut } = useAuth();
  const openIssue = useOpenIssue();
  const queryClient = useQueryClient();
  const { data: projects, isLoading, error } = useProjects();
  const [searchText, setSearchText] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [selectedPriorities, setSelectedPriorities] = useState<string[]>([]);
  const [selectedAssignees, setSelectedAssignees] = useState<string[]>([]);
  const [projectFilter, setProjectFilter] = useState<string[]>([]);
  const [columnPages, setColumnPages] = useState<Record<string, number>>({});
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const pageSize = useBoardPageSize();
  const statusConfig = useStatusConfig();
  const boardColumns = useBoardColumnsConfig();
  /** AP-363：与项目看板共享每页状态数与左右箭头（每次点击滑动一格）。 */
  const columnPageSize = useBoardColumnPageSize();
  const [statusStart, setStatusStart] = useState(0);
  const canWrite = Boolean(user);
  const visibleStatusColumns = STATUS_COLUMNS.filter((col) => isBoardColumnVisible(boardColumns, col.category));
  const maxStatusStart = Math.max(0, visibleStatusColumns.length - columnPageSize);
  const currentStatusStart = Math.min(statusStart, maxStatusStart);
  const canScrollStatusLeft = currentStatusStart > 0;
  const canScrollStatusRight = currentStatusStart < maxStatusStart;
  const visiblePageColumns = visibleStatusColumns.slice(currentStatusStart, currentStatusStart + columnPageSize);

  const issueResults = useQueries({
    queries: (projects ?? []).map((project) => ({
      queryKey: [...projectQueryKey(project.key), "issues", "sort=updated"],
      queryFn: () => apiRequest<IssueSummary[]>(`/projects/${project.key}/issues?sort=updated`),
    })),
  });

  const detailResults = useQueries({
    queries: (projects ?? []).map((project) => ({
      queryKey: [...projectQueryKey(project.key), "detail"],
      queryFn: () => apiRequest<ProjectDetail>(`/projects/${project.key}`),
    })),
  });

  const allIssues = useMemo<GlobalIssue[]>(() => {
    const rows: GlobalIssue[] = [];
    (projects ?? []).forEach((project, index) => {
      const issues = issueResults[index]?.data;
      if (issues) {
        for (const issue of issues) rows.push({ ...issue, projectKey: project.key });
      }
    });
    return rows;
  }, [projects, issueResults]);

  const projectDetails = useMemo(() => {
    const map = new Map<string, ProjectDetail>();
    (projects ?? []).forEach((project, index) => {
      const detail = detailResults[index]?.data;
      if (detail) map.set(project.key, detail);
    });
    return map;
  }, [projects, detailResults]);

  const assigneeOptions = useMemo(() => {
    const map = new Map<number, { id: number; displayName: string; email: string; avatarColor: string }>();
    for (const issue of allIssues) {
      if (issue.assignee && !map.has(issue.assignee.id)) map.set(issue.assignee.id, issue.assignee);
    }
    return [...map.values()].map((member) => ({ value: String(member.id), label: member.displayName }));
  }, [allIssues]);

  const hasFilters = Boolean(
    searchText.trim() ||
      selectedTypes.length ||
      selectedPriorities.length ||
      selectedAssignees.length ||
      projectFilter.length,
  );
  const resetColumnPages = () => setColumnPages({});

  const keyword = searchText.trim().toLowerCase();
  const filtered = useMemo(
    () =>
      allIssues.filter((issue) => {
        if (projectFilter.length && !projectFilter.includes(issue.projectKey)) return false;
        if (selectedTypes.length && !selectedTypes.includes(issue.type)) return false;
        if (selectedPriorities.length && !selectedPriorities.includes(issue.priority)) return false;
        if (selectedAssignees.length && !selectedAssignees.includes(String(issue.assignee?.id ?? "unassigned")))
          return false;
        if (!keyword) return true;
        return `${issue.projectKey} ${issue.key} ${issue.title}`.toLowerCase().includes(keyword);
      }),
    [allIssues, projectFilter, selectedTypes, selectedPriorities, selectedAssignees, keyword],
  );

  const grouped = useMemo(() => {
    const map = new Map<ColumnCategory, GlobalIssue[]>(STATUS_COLUMNS.map((col) => [col.category, []]));
    for (const issue of filtered) {
      const bucket = map.get(issue.columnCategory) ?? map.get("Draft")!;
      bucket.push(issue);
    }
    for (const bucket of map.values()) {
      bucket.sort((a, b) => b.updatedAtUtc.localeCompare(a.updatedAtUtc) || a.rank - b.rank);
    }
    return map;
  }, [filtered]);

  const setPage = (category: string, page: number) => setColumnPages((prev) => ({ ...prev, [category]: page }));

  const moveIssue = useMutation({
    mutationFn: (payload: {
      issueId: number;
      projectKey: string;
      targetCategory: ColumnCategory;
      beforeIssueId: number | null;
    }) => {
      const column = projectDetails
        .get(payload.projectKey)
        ?.columns.find((item) => item.category === payload.targetCategory);
      if (!column) throw new Error(`项目 ${payload.projectKey} 缺少目标状态列`);
      return apiRequest(`/issues/${payload.issueId}/move`, {
        method: "POST",
        body: JSON.stringify({ columnId: column.id, beforeIssueId: payload.beforeIssueId }),
      });
    },
    onSuccess: (_data, payload) => {
      queryClient.invalidateQueries({ queryKey: projectQueryKey(payload.projectKey) });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
    onSettled: () => {
      setDraggingId(null);
      setDropTarget(null);
    },
  });

  const draggingIssue = draggingId ? (allIssues.find((issue) => issue.id === draggingId) ?? null) : null;

  const dropOnColumn = (category: ColumnCategory) => {
    if (!draggingIssue) return;
    setDropTarget(null);
    moveIssue.mutate({
      issueId: draggingIssue.id,
      projectKey: draggingIssue.projectKey,
      targetCategory: category,
      beforeIssueId: null,
    });
  };

  const dropOnCard = (category: ColumnCategory, beforeIssueId: number) => {
    if (!draggingIssue || draggingIssue.id === beforeIssueId) return;
    setDropTarget(null);
    // AP-142: 后端 /issues/{id}/move 的 beforeIssueId 必须属于同一项目；
    // 全局看板跨项目拖到某张卡片上时退化为追加到目标列末尾，避免「目标位置不存在」。
    const beforeIssue = allIssues.find((issue) => issue.id === beforeIssueId);
    const sameProjectBefore = beforeIssue && beforeIssue.projectKey === draggingIssue.projectKey;
    moveIssue.mutate({
      issueId: draggingIssue.id,
      projectKey: draggingIssue.projectKey,
      targetCategory: category,
      beforeIssueId: sameProjectBefore ? beforeIssueId : null,
    });
  };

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
            <h1>全部项目看板</h1>
            <p className="muted">
              {projects
                ? `${projects.reduce((sum, item) => sum + item.issueCount, 0)} 个问题 · ${projects.reduce((sum, item) => sum + item.openIssueCount, 0)} 个未完成`
                : "拖拽卡片即可修改状态"}
            </p>
          </div>
          <div className="heading-actions">
            <BoardColumnSettings categories={STATUS_COLUMNS} />
          </div>
        </section>

        <section className="filter-bar panel board-filter-bar" aria-label="全局看板筛选栏">
          <input
            className="filter-search"
            aria-label="看板快捷搜索"
            placeholder="搜索标题、编号、描述或评论…"
            value={searchText}
            onChange={(event) => {
              setSearchText(event.target.value);
              resetColumnPages();
            }}
          />
          <MultiSelect
            label="项目"
            options={(projects ?? []).map((project) => ({
              value: project.key,
              label: `${project.key} · ${project.name}`,
            }))}
            selected={projectFilter}
            onChange={(values) => {
              setProjectFilter(values);
              resetColumnPages();
            }}
          />
          <MultiSelect
            label="类型"
            options={ISSUE_TYPES.map((type) => ({ value: type, label: ISSUE_TYPE_LABEL[type] }))}
            selected={selectedTypes}
            onChange={(values) => {
              setSelectedTypes(values);
              resetColumnPages();
            }}
          />
          <MultiSelect
            label="优先级"
            options={PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABEL[priority] }))}
            selected={selectedPriorities}
            onChange={(values) => {
              setSelectedPriorities(values);
              resetColumnPages();
            }}
          />
          <MultiSelect
            label="负责人"
            options={[...assigneeOptions, { value: "unassigned", label: "未分配" }]}
            selected={selectedAssignees}
            onChange={(values) => {
              setSelectedAssignees(values);
              resetColumnPages();
            }}
          />
          {hasFilters ? (
            <button
              type="button"
              className="link-button"
              onClick={() => {
                setSearchText("");
                setProjectFilter([]);
                setSelectedTypes([]);
                setSelectedPriorities([]);
                setSelectedAssignees([]);
                resetColumnPages();
              }}
            >
              清空筛选
            </button>
          ) : null}
        </section>

        {isLoading ? <BoardSkeleton /> : null}
        {error ? <p className="form-error">{(error as Error).message}</p> : null}
        {moveIssue.isError ? <p className="form-error">{(moveIssue.error as Error).message}</p> : null}

        <div className="board-column-pagination" role="group" aria-label="状态栏左右滑动">
          <button
            type="button"
            className="board-column-arrow"
            aria-label="向左滑动一个状态"
            title="向左滑动一个状态"
            disabled={!canScrollStatusLeft}
            onClick={() => setStatusStart(Math.max(0, currentStatusStart - 1))}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m15 18-6-6 6-6" />
            </svg>
          </button>
          <button
            type="button"
            className="board-column-arrow"
            aria-label="向右滑动一个状态"
            title="向右滑动一个状态"
            disabled={!canScrollStatusRight}
            onClick={() => setStatusStart(Math.min(maxStatusStart, currentStatusStart + 1))}
          >
            <svg
              width="16"
              height="16"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="m9 18 6-6-6-6" />
            </svg>
          </button>
        </div>

        <div className="board" role="group" aria-label="全部项目状态看板">
          {visiblePageColumns.map((column) => {
            const items = grouped.get(column.category) ?? [];
            const paged = paginate(items, columnPages[column.category] ?? 1, pageSize);
            const isDropTarget = dropTarget === `col-${column.category}`;
            const setColumnPage = (page: number) => setPage(column.category, page);
            return (
              <section
                className={`board-column${isDropTarget ? " drop-target" : ""}`}
                key={column.category}
                aria-label={`${column.name} ${items.length}`}
                onDragOver={(event) => {
                  if (!draggingId) return;
                  event.preventDefault();
                  setDropTarget(`col-${column.category}`);
                }}
                onDragLeave={(event) => {
                  if (event.currentTarget === event.target) setDropTarget(null);
                }}
                onDrop={(event) => {
                  event.preventDefault();
                  dropOnColumn(column.category);
                }}
              >
                <header className="board-column-header">
                  <div className="board-column-title">
                    <span className={`column-dot category-${column.category.toLowerCase()}`} />
                    <strong>{resolveDisplayStatusLabel(statusConfig, column.category, column.name)}</strong>
                    <span className="count-pill">{items.length}</span>
                    <span className="board-range-info muted tiny">
                      第 {paged.start}–{paged.end} 条 / 共 {paged.total} 条
                    </span>
                  </div>
                </header>

                {paged.totalPages > 1 ? (
                  <nav className="board-pagination" aria-label={`${column.name} 分页`}>
                    <div className="board-pagination-actions">
                      <button
                        type="button"
                        className="button ghost small"
                        disabled={paged.page <= 1}
                        onClick={() => setColumnPage(paged.page - 1)}
                      >
                        上一页
                      </button>
                      <span className="board-page-indicator muted tiny">
                        {paged.page} / {paged.totalPages}
                      </span>
                      <button
                        type="button"
                        className="button ghost small"
                        disabled={paged.page >= paged.totalPages}
                        onClick={() => setColumnPage(paged.page + 1)}
                      >
                        下一页
                      </button>
                    </div>
                  </nav>
                ) : null}

                <div className="board-column-body">
                  {items.length === 0 ? <p className="column-empty">把卡片拖到这里，或点击 ＋ 新建</p> : null}
                  {paged.items.map((issue) => {
                    const isDragging = draggingId === issue.id;
                    const isCardTarget = dropTarget === `card-${issue.id}`;
                    return (
                      <article
                        key={issue.id}
                        className={`issue-card${isDragging ? " dragging" : ""}${isCardTarget ? " card-target" : ""}${issue.columnCategory === "Closed" ? " is-closed" : ""}`}
                        draggable={canWrite}
                        onDragStart={(event) => {
                          event.dataTransfer.setData("text/plain", String(issue.id));
                          event.dataTransfer.effectAllowed = "move";
                          setDraggingId(issue.id);
                        }}
                        onDragEnd={() => {
                          setDraggingId(null);
                          setDropTarget(null);
                        }}
                        onDragOver={(event) => {
                          if (!draggingId) return;
                          event.preventDefault();
                          event.stopPropagation();
                          setDropTarget(`card-${issue.id}`);
                        }}
                        onDrop={(event) => {
                          event.preventDefault();
                          event.stopPropagation();
                          dropOnCard(column.category, issue.id);
                        }}
                        onClick={() => openIssue(issue.key)}
                      >
                        <div className="issue-card-top">
                          <span className="project-key accent" style={projectAccentStyle(issue.projectKey)}>
                            {issue.projectKey}
                          </span>
                          <TypeBadge type={issue.type} compact />
                          <span className="issue-key">{issue.key}</span>
                          {issue.storyPoints != null ? <span className="points-chip">{issue.storyPoints}</span> : null}
                          {issue.autoExecute ? (
                            <span
                              className="auto-execute-badge"
                              title="自动提交代码并部署"
                              role="img"
                              aria-label="自动部署机器人"
                            >
                              <svg
                                width="15"
                                height="15"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                                aria-hidden="true"
                              >
                                <rect x="4" y="8" width="16" height="12" rx="3" />
                                <path d="M12 8V4M9 4h6M2 13h2M20 13h2" />
                                <circle cx="9" cy="14" r="1" fill="currentColor" stroke="none" />
                                <circle cx="15" cy="14" r="1" fill="currentColor" stroke="none" />
                                <path d="M9.5 17h5" />
                              </svg>
                            </span>
                          ) : null}
                        </div>
                        <h3>{issue.title}</h3>
                        <div className="issue-card-foot">
                          <PriorityBadge priority={issue.priority} compact />
                          {issue.dueDate ? (
                            <span className="muted tiny">截止 {formatMonthDay(issue.dueDate)}</span>
                          ) : null}
                          <span className="spacer" />
                          {issue.commentCount > 0 ? <span className="tiny muted">💬 {issue.commentCount}</span> : null}
                          {issue.attachmentCount > 0 ? (
                            <span className="tiny muted">📎 {issue.attachmentCount}</span>
                          ) : null}
                          <Avatar user={issue.assignee} size={22} title={issue.assignee?.displayName ?? "未分配"} />
                        </div>
                        <div className="issue-card-meta muted tiny">更新于 {formatRelative(issue.updatedAtUtc)}</div>
                      </article>
                    );
                  })}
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
