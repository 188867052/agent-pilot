import { useMutation } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { apiRequest } from "../api";
import { Avatar } from "../components/avatar";
import { PriorityBadge, TypeBadge } from "../components/badges";
import BoardColumnSettings from "../components/board-column-settings";
import IssueCreateDialog from "../components/issue-create-dialog";
import MultiSelect from "../components/multi-select";
import { BoardSkeleton } from "../components/skeleton";
import { useBoardPageSize } from "../hooks/use-board-page-size";
import { useOpenIssue } from "../hooks/use-open-issue";
import { useBoard, useIssueSearch, useProject, useProjects, useRefreshProject } from "../hooks/use-project-data";
import { useBoardColumnPageSize } from "../lib/board-column-pagination";
import { isBoardColumnVisible, useBoardColumnsConfig } from "../lib/board-columns";
import { ISSUE_TYPE_LABEL, ISSUE_TYPES, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { formatMonthDay, formatRelative } from "../lib/format";
import { paginate } from "../lib/pagination";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { IssueSummary } from "../lib/types";

export default function BoardPage() {
  const { projectKey = "" } = useParams();
  const openIssue = useOpenIssue();
  const refreshProject = useRefreshProject(projectKey);
  const { data: project } = useProject(projectKey);
  const { data: projects } = useProjects();

  // 迭代范围放在 URL 上：进入问题详情再返回时，看板仍停在同一迭代。
  const [params, setParams] = useSearchParams();
  const sprintParam = params.get("sprintId");
  const sprintId: number | "" = sprintParam ? Number(sprintParam) : "";
  // AP-80: 看板始终按最近更新倒序，最近更新的卡片排在最前（JIRA-45）。
  const { data: board, isLoading, error } = useBoard(projectKey, sprintId === "" ? null : Number(sprintId));

  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [createForColumn, setCreateForColumn] = useState<number | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  /** 每列独立页码；列内问题变化后由 paginate 自动裁剪越界页码。 */
  const [columnPages, setColumnPages] = useState<Record<number, number>>({});
  /** JIRA-41: 每列每页固定 5 条。 */
  const boardPageSize = useBoardPageSize();
  const statusConfig = useStatusConfig();
  const boardColumns = useBoardColumnsConfig();
  /** AP-363：状态栏水平翻页（默认展示 5 个状态，右上角设置按钮可调整；左右箭头每次点击滑动一格）。 */
  const columnPageSize = useBoardColumnPageSize();
  const [statusStart, setStatusStart] = useState(0);

  const visibleColumns = useMemo(
    () => (board?.columns ?? []).filter(({ column }) => isBoardColumnVisible(boardColumns, column.category)),
    [board, boardColumns],
  );
  const maxStatusStart = Math.max(0, visibleColumns.length - columnPageSize);
  const currentStatusStart = Math.min(statusStart, maxStatusStart);
  const canScrollStatusLeft = currentStatusStart > 0;
  const canScrollStatusRight = currentStatusStart < maxStatusStart;
  const pagedColumns = visibleColumns.slice(currentStatusStart, currentStatusStart + columnPageSize);

  /** JIRA-52: 看板快捷搜索栏（参考列表页筛选栏），在前端按列实时过滤卡片。 */
  const [searchText, setSearchText] = useState("");
  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [selectedPriorities, setSelectedPriorities] = useState<string[]>([]);
  const [selectedAssignees, setSelectedAssignees] = useState<string[]>([]);
  const hasFilters = Boolean(
    searchText.trim() || selectedTypes.length || selectedPriorities.length || selectedAssignees.length,
  );
  const resetColumnPages = () => setColumnPages({});
  // AP-97: 结合后端搜索（标题/描述/评论）与前端编号匹配，实时过滤看板卡片。
  const { data: searchMatches } = useIssueSearch(projectKey, searchText);
  const searchIds = useMemo(() => new Set((searchMatches ?? []).map((item) => item.id)), [searchMatches]);

  const filterIssues = (issues: IssueSummary[]) => {
    const query = searchText.trim().toLowerCase();
    return issues.filter((issue) => {
      if (query) {
        const basic = `${issue.key} ${issue.title}`.toLowerCase().includes(query);
        if (!basic && !searchIds.has(issue.id)) return false;
      }
      if (selectedTypes.length && !selectedTypes.includes(issue.type)) return false;
      if (selectedPriorities.length && !selectedPriorities.includes(issue.priority)) return false;
      if (selectedAssignees.length && !selectedAssignees.includes(String(issue.assignee?.id ?? "unassigned")))
        return false;
      return true;
    });
  };

  const members = project?.members ?? [];
  const projectSummary = projects?.find((item) => item.key === projectKey);
  const canWrite = Boolean(project) && project!.myRole !== "Viewer";

  const moveIssue = useMutation({
    mutationFn: (payload: { issueId: number; columnId: number; beforeIssueId: number | null }) =>
      apiRequest(`/issues/${payload.issueId}/move`, {
        method: "POST",
        body: JSON.stringify({ columnId: payload.columnId, beforeIssueId: payload.beforeIssueId }),
      }),
    onSuccess: () => refreshProject(),
    onSettled: () => {
      setDraggingId(null);
      setDropTarget(null);
    },
  });

  const dropOnColumn = (columnId: number) => {
    if (!draggingId) return;
    setDropTarget(null);
    moveIssue.mutate({ issueId: draggingId, columnId, beforeIssueId: null });
  };

  const dropOnCard = (columnId: number, beforeIssueId: number) => {
    if (!draggingId || draggingId === beforeIssueId) return;
    setDropTarget(null);
    moveIssue.mutate({ issueId: draggingId, columnId, beforeIssueId });
  };

  const openCreate = (columnId?: number) => {
    setCreateForColumn(columnId);
    setCreating(true);
  };

  return (
    <div className="board-page">
      <section className="page-heading compact">
        <div>
          <p className="eyebrow">看板</p>
          <h1>{project?.name ?? projectKey}</h1>
          <p className="muted">
            {projectSummary
              ? `${projectSummary.issueCount} 个问题 · ${projectSummary.openIssueCount} 个未完成`
              : "拖拽卡片即可修改状态"}
          </p>
        </div>
        <div className="heading-actions">
          <BoardColumnSettings
            categories={(board?.columns ?? []).map(({ column }) => ({ category: column.category, name: column.name }))}
          />
          <label className="inline-field">
            <span className="muted">范围</span>
            <select
              value={sprintId}
              onChange={(event) => {
                const next = new URLSearchParams(params);
                if (event.target.value === "") next.delete("sprintId");
                else next.set("sprintId", event.target.value);
                setParams(next, { replace: true });
              }}
            >
              <option value="">全部问题</option>
              {board?.sprints.map((sprint) => (
                <option key={sprint.id} value={sprint.id}>
                  {sprint.name}
                  {sprint.state === "Active" ? "（进行中）" : ""}
                </option>
              ))}
            </select>
          </label>
          {canWrite ? (
            <button type="button" className="button primary" onClick={() => openCreate()}>
              新建问题
            </button>
          ) : null}
        </div>
      </section>

      {isLoading ? <BoardSkeleton /> : null}
      {error ? <p className="form-error">{(error as Error).message}</p> : null}

      {/* JIRA-52: 看板快捷搜索栏，与列表页筛选栏风格一致。 */}
      <section className="filter-bar panel board-filter-bar" aria-label="看板筛选栏">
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
          options={[
            ...members.map((member) => ({ value: String(member.user.id), label: member.user.displayName })),
            { value: "unassigned", label: "未分配" },
          ]}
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

      {/* AP-363：状态卡片上方的左右箭头，每次点击滑动一格。 */}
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

      <div className="board">
        {pagedColumns.map(({ column, issues }) => {
          const visibleIssues = filterIssues(issues);
          const overLimit = column.wipLimit != null && issues.length > column.wipLimit;
          const isDropTarget = dropTarget === `col-${column.id}`;
          const paged = paginate(visibleIssues, columnPages[column.id] ?? 1, boardPageSize);
          const setColumnPage = (page: number) => setColumnPages((current) => ({ ...current, [column.id]: page }));

          return (
            <section
              key={column.id}
              className={`board-column${isDropTarget ? " drop-target" : ""}${overLimit ? " over-limit" : ""}`}
              onDragOver={(event) => {
                if (!draggingId) return;
                event.preventDefault();
                setDropTarget(`col-${column.id}`);
              }}
              onDragLeave={(event) => {
                if (event.currentTarget === event.target) setDropTarget(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                dropOnColumn(column.id);
              }}
            >
              <header className="board-column-header">
                <div className="board-column-title">
                  <span className={`column-dot category-${column.category.toLowerCase()}`} />
                  <strong>{resolveDisplayStatusLabel(statusConfig, column.category, column.name)}</strong>
                  <span className="count-pill">{visibleIssues.length}</span>
                  <span className="board-range-info muted tiny">
                    第 {paged.start}–{paged.end} 条 / 共 {paged.total} 条
                  </span>
                  {column.wipLimit != null ? (
                    <span className={`muted wip${overLimit ? " over" : ""}`} title="WIP 上限">
                      / {column.wipLimit}
                    </span>
                  ) : null}
                </div>
                {canWrite ? (
                  <button
                    type="button"
                    className="icon-button"
                    title="在本列新建问题"
                    onClick={() => openCreate(column.id)}
                  >
                    ＋
                  </button>
                ) : null}
              </header>

              {/* JIRA-41 / AP-92: 分页条只保留上一页/下一页与“当前/总数”，单行不换行；只有一页时不显示分页条。 */}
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
                {visibleIssues.length === 0 ? <p className="column-empty">把卡片拖到这里，或点击 ＋ 新建</p> : null}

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
                        dropOnCard(column.id, issue.id);
                      }}
                      onClick={() => openIssue(issue.key)}
                    >
                      <div className="issue-card-top">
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

      {creating ? (
        <IssueCreateDialog
          projectKey={projectKey}
          columns={project?.columns ?? []}
          sprints={board?.sprints ?? []}
          members={members}
          defaultColumnId={createForColumn}
          defaultSprintId={sprintId === "" ? null : Number(sprintId)}
          onClose={() => setCreating(false)}
          onCreated={(issue) => openIssue(issue.key)}
        />
      ) : null}
    </div>
  );
}
