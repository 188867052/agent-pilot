import { useMutation } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { apiRequest } from "../api";
import { Avatar } from "../components/avatar";
import { PriorityBadge, TypeBadge } from "../components/badges";
import { useConfirm } from "../components/confirm-provider";
import MultiSelect from "../components/multi-select";
import SingleSelect from "../components/single-select";
import { ListSkeleton } from "../components/skeleton";
import { useOpenIssue } from "../hooks/use-open-issue";
import { useBacklog, useProject, useRefreshProject } from "../hooks/use-project-data";
import { ISSUE_TYPE_LABEL, ISSUE_TYPES, PRIORITIES, PRIORITY_LABEL, SPRINT_STATE_LABEL } from "../lib/enums";
import { daysUntil, formatMonthDay } from "../lib/format";
import { type PagedResult, pageNumbers, paginate } from "../lib/pagination";
import { type SortField, sortIssues } from "../lib/sort-issues";
import type { IssueSummary, SprintDto } from "../lib/types";

const BACKLOG_PAGE_SIZE = 10;

function BacklogPagination({ result, onPage }: { result: PagedResult<IssueSummary>; onPage: (page: number) => void }) {
  if (result.total === 0) return null;
  return (
    <nav className="backlog-pagination" aria-label="问题分页">
      <span className="muted tiny">
        第 {result.start}–{result.end} 条 / 共 {result.total} 条
      </span>
      <div className="backlog-pagination-actions">
        <button
          type="button"
          className="button ghost small"
          disabled={result.page <= 1}
          onClick={() => onPage(result.page - 1)}
        >
          上一页
        </button>
        {pageNumbers(result.page, result.totalPages).map((number, index) =>
          number === null ? (
            <span key={`gap-${index}`} className="pagination-gap">
              …
            </span>
          ) : (
            <button
              key={number}
              type="button"
              className={`button small ${number === result.page ? "primary" : "ghost"}`}
              aria-current={number === result.page ? "page" : undefined}
              onClick={() => onPage(number)}
            >
              {number}
            </button>
          ),
        )}
        <button
          type="button"
          className="button ghost small"
          disabled={result.page >= result.totalPages}
          onClick={() => onPage(result.page + 1)}
        >
          下一页
        </button>
      </div>
    </nav>
  );
}

export default function BacklogPage() {
  const { projectKey = "" } = useParams();
  const openIssue = useOpenIssue();
  const refreshProject = useRefreshProject(projectKey);
  const { data: project } = useProject(projectKey);
  const { data: backlog, isLoading, error } = useBacklog(projectKey);
  const confirm = useConfirm();

  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropZone, setDropZone] = useState<string | null>(null);
  const [creatingSprint, setCreatingSprint] = useState(false);
  /** JIRA-62: 正在编辑的迭代与表单值（与新建表单共用字段结构）。 */
  const [editingSprintId, setEditingSprintId] = useState<number | null>(null);
  const [sprintName, setSprintName] = useState("");
  const [sprintGoal, setSprintGoal] = useState("");
  const [sprintStart, setSprintStart] = useState("");
  const [sprintEnd, setSprintEnd] = useState("");
  /** 每个迭代和 Backlog 区各自独立分页，拖拽/新建后由 paginate 自动裁剪越界页。 */
  const [listPages, setListPages] = useState<Record<string, number>>({});
  const setListPage = (key: string, page: number) => setListPages((current) => ({ ...current, [key]: page }));

  const canWrite = Boolean(project) && project!.myRole !== "Viewer";

  // 搜索与筛选与问题列表一致：关键字 + 多选类型/优先级，条件写进 URL（如 ?types=Task,Bug）。
  const [params, setParams] = useSearchParams();
  const paramString = params.toString();
  const fieldSearch = params.get("search") ?? "";
  const selectedTypes = (params.get("types") ?? "").split(",").filter(Boolean);
  const selectedPriorities = (params.get("priorities") ?? "").split(",").filter(Boolean);
  const setParam = (key: string, value?: string | null) => {
    const next = new URLSearchParams(params);
    if (value) next.set(key, value);
    else next.delete(key);
    setParams(next, { replace: true });
  };
  const setMultiParam = (key: string, values: string[]) => setParam(key, values.length ? values.join(",") : null);
  const [searchText, setSearchText] = useState(fieldSearch);
  useEffect(() => {
    if (searchText.trim() === fieldSearch) return undefined;
    const timer = window.setTimeout(() => setParam("search", searchText.trim() || null), 300);
    return () => window.clearTimeout(timer);
  }, [searchText, fieldSearch]);

  // 排序与筛选同时作用于每个迭代列表和未规划列表。
  const [sortField, setSortField] = useState<SortField | "">("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const prepareIssues = (list: IssueSummary[]) => {
    const term = fieldSearch.trim().toLowerCase();
    const filtered = list.filter(
      (issue) =>
        (!term || issue.title.toLowerCase().includes(term) || issue.key.toLowerCase().includes(term)) &&
        (selectedTypes.length === 0 || selectedTypes.includes(issue.type)) &&
        (selectedPriorities.length === 0 || selectedPriorities.includes(issue.priority)),
    );
    return sortIssues(filtered, sortField || null, sortDir);
  };
  const visibleBacklog = useMemo(
    () => prepareIssues(backlog?.backlogIssues ?? []),
    [backlog?.backlogIssues, fieldSearch, paramString, sortField, sortDir],
  );
  const backlogPaged = useMemo(
    () => paginate(visibleBacklog, listPages.backlog ?? 1, BACKLOG_PAGE_SIZE),
    [visibleBacklog, listPages.backlog],
  );

  const assignSprint = useMutation({
    mutationFn: (payload: { issueId: number; sprintId: number | null }) =>
      apiRequest(`/issues/${payload.issueId}/sprint`, {
        method: "POST",
        body: JSON.stringify({ sprintId: payload.sprintId }),
      }),
    onSuccess: () => refreshProject(),
    onSettled: () => {
      setDraggingId(null);
      setDropZone(null);
    },
  });

  const createSprint = useMutation({
    mutationFn: () =>
      apiRequest<SprintDto>(`/projects/${projectKey}/sprints`, {
        method: "POST",
        body: JSON.stringify({
          name: sprintName.trim(),
          goal: sprintGoal.trim() || null,
          startDate: sprintStart || null,
          endDate: sprintEnd || null,
        }),
      }),
    onSuccess: () => {
      setSprintName("");
      setSprintGoal("");
      setSprintStart("");
      setSprintEnd("");
      setCreatingSprint(false);
      refreshProject();
    },
  });

  const updateSprint = useMutation({
    mutationFn: (payload: {
      sprintId: number;
      name: string;
      goal: string | null;
      startDate: string | null;
      endDate: string | null;
    }) =>
      apiRequest<SprintDto>(`/sprints/${payload.sprintId}`, {
        method: "PUT",
        body: JSON.stringify({
          name: payload.name.trim(),
          goal: payload.goal?.trim() || null,
          startDate: payload.startDate || null,
          endDate: payload.endDate || null,
        }),
      }),
    onSuccess: () => {
      setEditingSprintId(null);
      setSprintName("");
      setSprintGoal("");
      setSprintStart("");
      setSprintEnd("");
      refreshProject();
    },
  });

  const openEditSprint = (sprint: SprintDto) => {
    setCreatingSprint(false);
    setEditingSprintId(sprint.id);
    setSprintName(sprint.name);
    setSprintGoal(sprint.goal ?? "");
    setSprintStart(sprint.startDate ?? "");
    setSprintEnd(sprint.endDate ?? "");
  };

  const sprintAction = useMutation({
    mutationFn: (payload: { sprintId: number; action: "start" | "complete" | "delete" }) =>
      payload.action === "delete"
        ? apiRequest(`/sprints/${payload.sprintId}`, { method: "DELETE" })
        : apiRequest(`/sprints/${payload.sprintId}/${payload.action}`, { method: "POST" }),
    onSuccess: () => refreshProject(),
  });

  const dropInto = (sprintId: number | null) => {
    if (!draggingId) return;
    assignSprint.mutate({ issueId: draggingId, sprintId });
  };

  const renderIssueRow = (issue: IssueSummary) => (
    <li
      key={issue.id}
      className={`backlog-row${draggingId === issue.id ? " dragging" : ""}`}
      draggable={canWrite}
      onDragStart={(event) => {
        event.dataTransfer.setData("text/plain", String(issue.id));
        event.dataTransfer.effectAllowed = "move";
        setDraggingId(issue.id);
      }}
      onDragEnd={() => {
        setDraggingId(null);
        setDropZone(null);
      }}
      onClick={() => openIssue(issue.key)}
    >
      <TypeBadge type={issue.type} compact />
      <span className="issue-key">{issue.key}</span>
      <span className="backlog-title">{issue.title}</span>
      <PriorityBadge priority={issue.priority} compact />
      <span className="points-chip">{issue.storyPoints != null ? issue.storyPoints : ""}</span>
      <Avatar user={issue.assignee} size={22} />
    </li>
  );

  const renderSprintIssues = (sprint: SprintDto, issues: IssueSummary[]) => {
    const zoneKey = `sprint-${sprint.id}`;
    const paged = paginate(prepareIssues(issues), listPages[zoneKey] ?? 1, BACKLOG_PAGE_SIZE);
    return (
      <div
        className={`drop-zone${dropZone === zoneKey ? " active" : ""}`}
        onDragOver={(event) => {
          if (!draggingId) return;
          event.preventDefault();
          setDropZone(zoneKey);
        }}
        onDragLeave={(event) => {
          if (event.currentTarget === event.target) setDropZone(null);
        }}
        onDrop={(event) => {
          event.preventDefault();
          dropInto(sprint.id);
        }}
      >
        <ul className="backlog-field-labels" aria-hidden="true">
          <li>类型</li>
          <li>编号</li>
          <li className="label-title">标题</li>
          <li>优先级</li>
          <li>点</li>
          <li>负责人</li>
        </ul>
        {paged.total === 0 ? <p className="column-empty">没有符合条件的问题</p> : null}
        <BacklogPagination result={paged} onPage={(page) => setListPage(zoneKey, page)} />
        <ul className="backlog-list">{paged.items.map(renderIssueRow)}</ul>
      </div>
    );
  };

  return (
    <div className="backlog-page">
      <section className="page-heading compact">
        <div>
          <p className="eyebrow">规划</p>
          <h1>Backlog 与迭代</h1>
          <p className="muted">把问题拖进迭代，开始迭代后在看板里推进。</p>
        </div>
        <div className="heading-actions">
          {canWrite ? (
            <button type="button" className="button primary" onClick={() => setCreatingSprint((value) => !value)}>
              {creatingSprint ? "取消" : "新建迭代"}
            </button>
          ) : null}
        </div>
      </section>

      {creatingSprint ? (
        <form
          className="panel sprint-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (sprintName.trim()) createSprint.mutate();
          }}
        >
          <div className="form-grid">
            <label className="field">
              <span>迭代名称</span>
              <input
                value={sprintName}
                placeholder="例如 Sprint 4 · 性能优化"
                onChange={(event) => setSprintName(event.target.value)}
              />
            </label>
            <label className="field">
              <span>开始日期</span>
              <input type="date" value={sprintStart} onChange={(event) => setSprintStart(event.target.value)} />
            </label>
            <label className="field">
              <span>结束日期</span>
              <input type="date" value={sprintEnd} onChange={(event) => setSprintEnd(event.target.value)} />
            </label>
          </div>
          <label className="field">
            <span>迭代目标</span>
            <input
              value={sprintGoal}
              placeholder="一句话说明这个迭代要达成什么（可选）"
              onChange={(event) => setSprintGoal(event.target.value)}
            />
          </label>
          {createSprint.isError ? <p className="form-error">{(createSprint.error as Error).message}</p> : null}
          <div className="form-actions">
            <button type="submit" className="button primary" disabled={!sprintName.trim() || createSprint.isPending}>
              {createSprint.isPending ? "创建中…" : "创建迭代"}
            </button>
          </div>
        </form>
      ) : null}

      <section className="panel backlog-filters" aria-label="字段筛选与排序">
        <input
          className="filter-search"
          placeholder="搜索标题或编号…"
          value={searchText}
          onChange={(event) => setSearchText(event.target.value)}
        />
        <MultiSelect
          label="类型"
          options={ISSUE_TYPES.map((type) => ({ value: type, label: ISSUE_TYPE_LABEL[type] }))}
          selected={selectedTypes}
          onChange={(values) => setMultiParam("types", values)}
        />
        <MultiSelect
          label="优先级"
          options={PRIORITIES.map((priority) => ({ value: priority, label: PRIORITY_LABEL[priority] }))}
          selected={selectedPriorities}
          onChange={(values) => setMultiParam("priorities", values)}
        />
        <SingleSelect
          value={sortField}
          options={[
            { value: "", label: "按原顺序" },
            { value: "key", label: "按编号" },
            { value: "title", label: "按标题" },
            { value: "priority", label: "按优先级" },
            { value: "points", label: "按点数" },
            { value: "updated", label: "按更新时间" },
            { value: "assignee", label: "按负责人" },
          ]}
          onChange={(value) => setSortField(value as SortField | "")}
          ariaLabel="排序方式"
        />
        <button
          type="button"
          className="button ghost small"
          disabled={!sortField}
          onClick={() => setSortDir((current) => (current === "asc" ? "desc" : "asc"))}
        >
          {sortDir === "asc" ? "升序 ↑" : "降序 ↓"}
        </button>
        <button
          type="button"
          className="button ghost small"
          onClick={() => setParams(new URLSearchParams(), { replace: true })}
        >
          清空筛选
        </button>
      </section>

      {isLoading ? (
        <div className="panel skeleton-panel">
          <ListSkeleton />
        </div>
      ) : null}
      {error ? <p className="form-error">{(error as Error).message}</p> : null}

      <div className="sprint-sections">
        {(backlog?.sprints ?? []).map(({ sprint, issues }) => {
          const remainingDays = daysUntil(sprint.endDate);
          const progress = sprint.issueCount === 0 ? 0 : Math.round((sprint.doneCount / sprint.issueCount) * 100);

          return (
            <section key={sprint.id} className="panel sprint-block">
              <header className="sprint-header">
                <div>
                  <div className="sprint-title-row">
                    <h2>{sprint.name}</h2>
                    <span className={`state-chip state-${sprint.state.toLowerCase()}`}>
                      {SPRINT_STATE_LABEL[sprint.state]}
                    </span>
                    <span className="muted tiny">
                      {sprint.startDate ? formatMonthDay(sprint.startDate) : "未定"} –{" "}
                      {sprint.endDate ? formatMonthDay(sprint.endDate) : "未定"}
                      {remainingDays != null ? `（剩 ${remainingDays} 天）` : ""}
                    </span>
                  </div>
                  {sprint.goal ? <p className="muted">{sprint.goal}</p> : null}
                </div>
                <div className="sprint-actions">
                  <span className="muted tiny">
                    {sprint.doneCount}/{sprint.issueCount} 完成 · {sprint.donePoints}/{sprint.totalPoints} 点
                  </span>
                  {canWrite ? (
                    <button type="button" className="button ghost small" onClick={() => openEditSprint(sprint)}>
                      编辑迭代
                    </button>
                  ) : null}
                  {canWrite && sprint.state === "Future" ? (
                    <button
                      type="button"
                      className="button small"
                      onClick={() => sprintAction.mutate({ sprintId: sprint.id, action: "start" })}
                    >
                      开始迭代
                    </button>
                  ) : null}
                  {canWrite && sprint.state === "Active" ? (
                    <button
                      type="button"
                      className="button small"
                      onClick={async () => {
                        if (
                          await confirm({
                            message: "结束迭代后，未完成的问题会回到 Backlog，继续？",
                            confirmLabel: "结束迭代",
                          })
                        ) {
                          sprintAction.mutate({ sprintId: sprint.id, action: "complete" });
                        }
                      }}
                    >
                      结束迭代
                    </button>
                  ) : null}
                  {canWrite && sprint.state !== "Active" ? (
                    <button
                      type="button"
                      className="button ghost small danger"
                      onClick={async () => {
                        if (
                          await confirm({
                            message: `删除迭代「${sprint.name}」？其中的问题会回到 Backlog。`,
                            danger: true,
                            confirmLabel: "删除",
                          })
                        ) {
                          sprintAction.mutate({ sprintId: sprint.id, action: "delete" });
                        }
                      }}
                    >
                      删除
                    </button>
                  ) : null}
                </div>
              </header>

              {editingSprintId === sprint.id ? (
                <form
                  className="sprint-form sprint-edit-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    if (sprintName.trim()) {
                      updateSprint.mutate({
                        sprintId: sprint.id,
                        name: sprintName,
                        goal: sprintGoal,
                        startDate: sprintStart,
                        endDate: sprintEnd,
                      });
                    }
                  }}
                >
                  <div className="form-grid">
                    <label className="field">
                      <span>迭代名称</span>
                      <input
                        aria-label="编辑迭代名称"
                        value={sprintName}
                        onChange={(event) => setSprintName(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>开始日期</span>
                      <input
                        type="date"
                        aria-label="编辑开始日期"
                        value={sprintStart}
                        onChange={(event) => setSprintStart(event.target.value)}
                      />
                    </label>
                    <label className="field">
                      <span>结束日期</span>
                      <input
                        type="date"
                        aria-label="编辑结束日期"
                        value={sprintEnd}
                        onChange={(event) => setSprintEnd(event.target.value)}
                      />
                    </label>
                  </div>
                  <label className="field">
                    <span>迭代目标</span>
                    <input
                      aria-label="编辑迭代目标"
                      value={sprintGoal}
                      onChange={(event) => setSprintGoal(event.target.value)}
                    />
                  </label>
                  {updateSprint.isError ? <p className="form-error">{(updateSprint.error as Error).message}</p> : null}
                  <div className="form-actions">
                    <button
                      type="submit"
                      className="button primary small"
                      disabled={!sprintName.trim() || updateSprint.isPending}
                    >
                      {updateSprint.isPending ? "保存中…" : "保存迭代"}
                    </button>
                    <button
                      type="button"
                      className="button ghost small"
                      onClick={() => {
                        setEditingSprintId(null);
                        setSprintName("");
                        setSprintGoal("");
                        setSprintStart("");
                        setSprintEnd("");
                      }}
                    >
                      取消
                    </button>
                  </div>
                </form>
              ) : null}

              <div className="progress-track" title={`完成度 ${progress}%`}>
                <div className="progress-fill" style={{ width: `${progress}%` }} />
              </div>

              {renderSprintIssues(sprint, issues)}
            </section>
          );
        })}

        <section className="panel sprint-block backlog-block">
          <header className="sprint-header">
            <div>
              <h2>Backlog</h2>
              <p className="muted">{backlog?.backlogIssues.length ?? 0} 个未规划的问题</p>
            </div>
          </header>
          <div
            className={`drop-zone${dropZone === "backlog" ? " active" : ""}`}
            onDragOver={(event) => {
              if (!draggingId) return;
              event.preventDefault();
              setDropZone("backlog");
            }}
            onDragLeave={(event) => {
              if (event.currentTarget === event.target) setDropZone(null);
            }}
            onDrop={(event) => {
              event.preventDefault();
              dropInto(null);
            }}
          >
            <ul className="backlog-field-labels" aria-hidden="true">
              <li>类型</li>
              <li>编号</li>
              <li className="label-title">标题</li>
              <li>优先级</li>
              <li>点</li>
              <li>负责人</li>
            </ul>
            {backlogPaged.total === 0 ? <p className="column-empty">没有符合条件的问题</p> : null}
            <BacklogPagination result={backlogPaged} onPage={(page) => setListPage("backlog", page)} />
            <ul className="backlog-list">{backlogPaged.items.map(renderIssueRow)}</ul>
          </div>
        </section>
      </div>

      {(backlog?.completedSprints.length ?? 0) > 0 ? (
        <section className="panel completed-sprints">
          <h2>已结束的迭代</h2>
          <ul>
            {backlog?.completedSprints.map((sprint) => (
              <li key={sprint.id}>
                <strong>{sprint.name}</strong>
                <span className="muted tiny">
                  {formatMonthDay(sprint.startDate)} – {formatMonthDay(sprint.endDate)} · {sprint.doneCount}/
                  {sprint.issueCount} 完成 · {sprint.donePoints}/{sprint.totalPoints} 点
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
