import { useMemo, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useOpenIssue } from "../hooks/use-open-issue";
import { useBacklog, useProject, useRefreshProject } from "../hooks/use-project-data";
import { ISSUE_TYPES, ISSUE_TYPE_LABEL, PRIORITIES, PRIORITY_LABEL, SPRINT_STATE_LABEL } from "../lib/enums";
import { sortIssues, type SortField } from "../lib/sort-issues";
import { daysUntil, formatMonthDay } from "../lib/format";
import { pageNumbers, paginate, type PagedResult } from "../lib/pagination";
import type { IssueSummary, SprintDto } from "../lib/types";
import { Avatar } from "../components/avatar";
import { useConfirm } from "../components/confirm-provider";
import { PriorityBadge, TypeBadge } from "../components/badges";
import MultiSelect from "../components/multi-select";

const BACKLOG_PAGE_SIZE = 10;

function BacklogPagination({ result, onPage }: { result: PagedResult<IssueSummary>; onPage: (page: number) => void }) {
  if (result.total === 0) return null;
  return (
    <nav className="backlog-pagination" aria-label="问题分页">
      <span className="muted tiny">第 {result.start}–{result.end} 条 / 共 {result.total} 条</span>
      <div className="backlog-pagination-actions">
        <button type="button" className="button ghost small" disabled={result.page <= 1} onClick={() => onPage(result.page - 1)}>
          上一页
        </button>
        {pageNumbers(result.page, result.totalPages).map((number, index) =>
          number === null ? (
            <span key={`gap-${index}`} className="pagination-gap">…</span>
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
          )
        )}
        <button type="button" className="button ghost small" disabled={result.page >= result.totalPages} onClick={() => onPage(result.page + 1)}>
          下一页
        </button>
      </div>
    </nav>
  );
}

export default function BacklogPage() {
  const { projectKey = "" } = useParams();
  const navigate = useNavigate();
  const openIssue = useOpenIssue();
  const refreshProject = useRefreshProject(projectKey);
  const { data: project } = useProject(projectKey);
  const { data: backlog, isLoading, error } = useBacklog(projectKey);
  const confirm = useConfirm();

  // 快捷搜索：按标题/编号关键字 + 多选类型，提交后跳转到问题列表并带上 URL 参数。
  const [quickSearch, setQuickSearch] = useState("");
  const [quickTypes, setQuickTypes] = useState<string[]>([]);
  const runQuickSearch = () => {
    const params = new URLSearchParams();
    if (quickSearch.trim()) params.set("search", quickSearch.trim());
    if (quickTypes.length) params.set("types", quickTypes.join(","));
    const query = params.toString();
    navigate(`/p/${projectKey}/list${query ? `?${query}` : ""}`);
  };

  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dropZone, setDropZone] = useState<string | null>(null);
  const [creatingSprint, setCreatingSprint] = useState(false);
  const [sprintName, setSprintName] = useState("");
  const [sprintGoal, setSprintGoal] = useState("");
  const [sprintStart, setSprintStart] = useState("");
  const [sprintEnd, setSprintEnd] = useState("");
  /** 每个迭代和 Backlog 区各自独立分页，拖拽/新建后由 paginate 自动裁剪越界页。 */
  const [listPages, setListPages] = useState<Record<string, number>>({});
  const setListPage = (key: string, page: number) =>
    setListPages((current) => ({ ...current, [key]: page }));

  const canWrite = Boolean(project) && project!.myRole !== "Viewer";

  // 字段筛选与排序同时作用于每个迭代列表和未规划列表。
  const [fieldSearch, setFieldSearch] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [priorityFilter, setPriorityFilter] = useState("");
  const [sortField, setSortField] = useState<SortField | "">("");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const prepareIssues = (list: IssueSummary[]) => {
    const term = fieldSearch.trim().toLowerCase();
    const filtered = list.filter((issue) =>
      (!term || issue.title.toLowerCase().includes(term) || issue.key.toLowerCase().includes(term)) &&
      (!typeFilter || issue.type === typeFilter) &&
      (!priorityFilter || issue.priority === priorityFilter)
    );
    return sortIssues(filtered, sortField || null, sortDir);
  };
  const visibleBacklog = useMemo(() => prepareIssues(backlog?.backlogIssues ?? []), [backlog?.backlogIssues, fieldSearch, typeFilter, priorityFilter, sortField, sortDir]);
  const backlogPaged = useMemo(
    () => paginate(visibleBacklog, listPages.backlog ?? 1, BACKLOG_PAGE_SIZE),
    [visibleBacklog, listPages.backlog]
  );

  const assignSprint = useMutation({
    mutationFn: (payload: { issueId: number; sprintId: number | null }) =>
      apiRequest(`/issues/${payload.issueId}/sprint`, {
        method: "POST",
        body: JSON.stringify({ sprintId: payload.sprintId })
      }),
    onSuccess: () => refreshProject(),
    onSettled: () => {
      setDraggingId(null);
      setDropZone(null);
    }
  });

  const createSprint = useMutation({
    mutationFn: () =>
      apiRequest<SprintDto>(`/projects/${projectKey}/sprints`, {
        method: "POST",
        body: JSON.stringify({
          name: sprintName.trim(),
          goal: sprintGoal.trim() || null,
          startDate: sprintStart || null,
          endDate: sprintEnd || null
        })
      }),
    onSuccess: () => {
      setSprintName("");
      setSprintGoal("");
      setSprintStart("");
      setSprintEnd("");
      setCreatingSprint(false);
      refreshProject();
    }
  });

  const sprintAction = useMutation({
    mutationFn: (payload: { sprintId: number; action: "start" | "complete" | "delete" }) =>
      payload.action === "delete"
        ? apiRequest(`/sprints/${payload.sprintId}`, { method: "DELETE" })
        : apiRequest(`/sprints/${payload.sprintId}/${payload.action}`, { method: "POST" }),
    onSuccess: () => refreshProject()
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
      {issue.storyPoints != null ? <span className="points-chip">{issue.storyPoints}</span> : null}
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
          <li>类型</li><li>编号</li><li className="label-title">标题</li><li>优先级</li><li>点</li><li>负责人</li>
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
              <input value={sprintName} placeholder="例如 Sprint 4 · 性能优化" onChange={(event) => setSprintName(event.target.value)} />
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
            <input value={sprintGoal} placeholder="一句话说明这个迭代要达成什么（可选）" onChange={(event) => setSprintGoal(event.target.value)} />
          </label>
          {createSprint.isError ? <p className="form-error">{(createSprint.error as Error).message}</p> : null}
          <div className="form-actions">
            <button type="submit" className="button primary" disabled={!sprintName.trim() || createSprint.isPending}>
              {createSprint.isPending ? "创建中…" : "创建迭代"}
            </button>
          </div>
        </form>
      ) : null}

      <section className="panel quick-search-bar" aria-label="快捷搜索">
        <span className="quick-search-label muted">快捷搜索</span>
        <input
          className="filter-search"
          placeholder="搜索标题或编号，回车打开列表…"
          value={quickSearch}
          onChange={(event) => setQuickSearch(event.target.value)}
          onKeyDown={(event) => { if (event.key === "Enter") runQuickSearch(); }}
        />
        <MultiSelect
          label="类型"
          options={ISSUE_TYPES.map((type) => ({ value: type, label: ISSUE_TYPE_LABEL[type] }))}
          selected={quickTypes}
          onChange={setQuickTypes}
        />
        <button type="button" className="button primary small" onClick={runQuickSearch}>搜索</button>
      </section>

      <section className="panel backlog-filters" aria-label="字段筛选与排序">
        <input
          className="filter-search"
          placeholder="搜索标题或编号…"
          value={fieldSearch}
          onChange={(event) => setFieldSearch(event.target.value)}
        />
        <select value={typeFilter} onChange={(event) => setTypeFilter(event.target.value)}>
          <option value="">全部类型</option>
          {ISSUE_TYPES.map((type) => <option key={type} value={type}>{ISSUE_TYPE_LABEL[type]}</option>)}
        </select>
        <select value={priorityFilter} onChange={(event) => setPriorityFilter(event.target.value)}>
          <option value="">全部优先级</option>
          {PRIORITIES.map((priority) => <option key={priority} value={priority}>{PRIORITY_LABEL[priority]}</option>)}
        </select>
        <select value={sortField} onChange={(event) => setSortField(event.target.value as SortField | "")}>
          <option value="">按原顺序</option>
          <option value="key">按编号</option>
          <option value="title">按标题</option>
          <option value="priority">按优先级</option>
          <option value="points">按点数</option>
          <option value="updated">按更新时间</option>
          <option value="assignee">按负责人</option>
        </select>
        <button
          type="button"
          className="button ghost small"
          disabled={!sortField}
          onClick={() => setSortDir((current) => (current === "asc" ? "desc" : "asc"))}
        >
          {sortDir === "asc" ? "升序 ↑" : "降序 ↓"}
        </button>
      </section>

      {isLoading ? <p className="muted">正在加载 Backlog…</p> : null}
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
                    <span className={`state-chip state-${sprint.state.toLowerCase()}`}>{SPRINT_STATE_LABEL[sprint.state]}</span>
                    <span className="muted tiny">
                      {sprint.startDate ? formatMonthDay(sprint.startDate) : "未定"} – {sprint.endDate ? formatMonthDay(sprint.endDate) : "未定"}
                      {remainingDays != null ? `（剩 ${remainingDays} 天）` : ""}
                    </span>
                  </div>
                  {sprint.goal ? <p className="muted">{sprint.goal}</p> : null}
                </div>
                <div className="sprint-actions">
                  <span className="muted tiny">
                    {sprint.doneCount}/{sprint.issueCount} 完成 · {sprint.donePoints}/{sprint.totalPoints} 点
                  </span>
                  {canWrite && sprint.state === "Future" ? (
                    <button type="button" className="button small" onClick={() => sprintAction.mutate({ sprintId: sprint.id, action: "start" })}>
                      开始迭代
                    </button>
                  ) : null}
                  {canWrite && sprint.state === "Active" ? (
                    <button
                      type="button"
                      className="button small"
                      onClick={async () => {
                        if (await confirm({ message: "结束迭代后，未完成的问题会回到 Backlog，继续？", confirmLabel: "结束迭代" })) {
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
                        if (await confirm({ message: `删除迭代「${sprint.name}」？其中的问题会回到 Backlog。`, danger: true, confirmLabel: "删除" })) {
                          sprintAction.mutate({ sprintId: sprint.id, action: "delete" });
                        }
                      }}
                    >
                      删除
                    </button>
                  ) : null}
                </div>
              </header>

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
              <li>类型</li><li>编号</li><li className="label-title">标题</li><li>优先级</li><li>点</li><li>负责人</li>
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
                  {formatMonthDay(sprint.startDate)} – {formatMonthDay(sprint.endDate)} · {sprint.doneCount}/{sprint.issueCount} 完成 ·{" "}
                  {sprint.donePoints}/{sprint.totalPoints} 点
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
