import { useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useOpenIssue } from "../hooks/use-open-issue";
import { useBoard, useProject, useProjects, useRefreshProject } from "../hooks/use-project-data";
import { formatMonthDay, formatRelative } from "../lib/format";
import { pageNumbers, paginate } from "../lib/pagination";
import IssueCreateDialog from "../components/issue-create-dialog";
import { Avatar } from "../components/avatar";
import { PriorityBadge, TypeBadge } from "../components/badges";

/** 看板每列固定每页条数，分页控件不提供每页条数下拉框。 */
const BOARD_PAGE_SIZE = 20;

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
  const { data: board, isLoading, error } = useBoard(projectKey, sprintId === "" ? null : Number(sprintId));

  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);
  const [createForColumn, setCreateForColumn] = useState<number | undefined>(undefined);
  const [creating, setCreating] = useState(false);
  /** 每列独立页码；列内问题变化后由 paginate 自动裁剪越界页码。 */
  const [columnPages, setColumnPages] = useState<Record<number, number>>({});

  const members = project?.members ?? [];
  const projectSummary = projects?.find((item) => item.key === projectKey);
  const canWrite = Boolean(project) && project!.myRole !== "Viewer";

  const moveIssue = useMutation({
    mutationFn: (payload: { issueId: number; columnId: number; beforeIssueId: number | null }) =>
      apiRequest(`/issues/${payload.issueId}/move`, {
        method: "POST",
        body: JSON.stringify({ columnId: payload.columnId, beforeIssueId: payload.beforeIssueId })
      }),
    onSuccess: () => refreshProject(),
    onSettled: () => {
      setDraggingId(null);
      setDropTarget(null);
    }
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
            {projectSummary ? `${projectSummary.issueCount} 个问题 · ${projectSummary.openIssueCount} 个未完成` : "拖拽卡片即可修改状态"}
          </p>
        </div>
        <div className="heading-actions">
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

      {isLoading ? <p className="muted">正在加载看板…</p> : null}
      {error ? <p className="form-error">{(error as Error).message}</p> : null}

      <div className="board">
        {board?.columns.map(({ column, issues }) => {
          const overLimit = column.wipLimit != null && issues.length > column.wipLimit;
          const isDropTarget = dropTarget === `col-${column.id}`;
          const paged = paginate(issues, columnPages[column.id] ?? 1, BOARD_PAGE_SIZE);
          const setColumnPage = (page: number) =>
            setColumnPages((current) => ({ ...current, [column.id]: page }));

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
                  <strong>{column.name}</strong>
                  <span className="count-pill">{issues.length}</span>
                  {column.wipLimit != null ? (
                    <span className={`muted wip${overLimit ? " over" : ""}`} title="WIP 上限">
                      / {column.wipLimit}
                    </span>
                  ) : null}
                </div>
                {canWrite ? (
                  <button type="button" className="icon-button" title="在本列新建问题" onClick={() => openCreate(column.id)}>
                    ＋
                  </button>
                ) : null}
              </header>

              <div className="board-column-body">
                {issues.length === 0 ? <p className="column-empty">把卡片拖到这里，或点击 ＋ 新建</p> : null}

                {paged.items.map((issue) => {
                  const isDragging = draggingId === issue.id;
                  const isCardTarget = dropTarget === `card-${issue.id}`;

                  return (
                    <article
                      key={issue.id}
                      className={`issue-card${isDragging ? " dragging" : ""}${isCardTarget ? " card-target" : ""}`}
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
                      </div>
                      <h3>{issue.title}</h3>
                      <div className="issue-card-foot">
                        <PriorityBadge priority={issue.priority} compact />
                        {issue.dueDate ? <span className="muted tiny">截止 {formatMonthDay(issue.dueDate)}</span> : null}
                        <span className="spacer" />
                        {issue.commentCount > 0 ? <span className="tiny muted">💬 {issue.commentCount}</span> : null}
                        {issue.attachmentCount > 0 ? <span className="tiny muted">📎 {issue.attachmentCount}</span> : null}
                        <Avatar user={issue.assignee} size={22} title={issue.assignee?.displayName ?? "未分配"} />
                      </div>
                      <div className="issue-card-meta muted tiny">更新于 {formatRelative(issue.updatedAtUtc)}</div>
                    </article>
                  );
                })}
              </div>

              {paged.totalPages > 1 ? (
                <nav className="board-pagination" aria-label={`${column.name} 分页`}>
                  <span className="muted tiny board-pagination-info">
                    第 {paged.start}–{paged.end} 条 / 共 {paged.total} 条
                  </span>
                  <div className="board-pagination-actions">
                    <button
                      type="button"
                      className="button ghost small"
                      disabled={paged.page <= 1}
                      onClick={() => setColumnPage(paged.page - 1)}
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
                          onClick={() => setColumnPage(number)}
                        >
                          {number}
                        </button>
                      )
                    )}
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
