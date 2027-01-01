import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { Avatar } from "../components/avatar";
import GlobalHeaderCenter from "../components/global-header-center";
import { StatIcon } from "../components/global-status-stats";
import Modal from "../components/modal";
import ScrollControls from "../components/scroll-controls";
import { SiteSwitcher } from "../components/site-switcher";
import UserBadge from "../components/user-badge";
import { useProjects } from "../hooks/use-project-data";
import { ROLE_LABEL } from "../lib/enums";
import { projectAccentStyle } from "../lib/project-color";
import { renderRichText } from "../lib/rich-text";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { ProjectDetail, ProjectSummary } from "../lib/types";

/** AP-267: 首页项目卡片每页最多显示 12 个项目。 */
const PROJECT_PAGE_SIZE = 12;

export default function ProjectsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const navigate = useNavigate();
  const { data: projects, isLoading, error } = useProjects();
  const statusConfig = useStatusConfig();
  const queryClient = useQueryClient();

  /** AP-64: 首页项目卡片拖拽排序并持久化到后端。 */
  // AP-256: 只记住「拖拽后的顺序」，卡片数据始终取自 useProjects() 的最新轮询结果，
  // 与页面上方「待办 / 进行中 / 待检测」统计胶囊共用同一刷新间隔一起刷新，不再冻结首屏快照。
  const [orderedIds, setOrderedIds] = useState<number[] | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const dragJustEndedRef = useRef(false);
  const displayProjects = useMemo(() => {
    const list = projects ?? [];
    if (!orderedIds) return list;
    const byId = new Map(list.map((item) => [item.id, item]));
    const ordered = orderedIds.map((id) => byId.get(id)).filter((item): item is ProjectSummary => Boolean(item));
    for (const item of list) {
      if (!orderedIds.includes(item.id)) ordered.push(item);
    }
    return ordered;
  }, [projects, orderedIds]);

  const [page, setPage] = useState(1);
  const totalProjects = displayProjects.length;
  const totalPages = Math.max(1, Math.ceil(totalProjects / PROJECT_PAGE_SIZE));
  const currentPage = Math.min(page, totalPages);
  const startIndex = (currentPage - 1) * PROJECT_PAGE_SIZE;
  const pagedProjects = displayProjects.slice(startIndex, startIndex + PROJECT_PAGE_SIZE);

  const reorderProjects = useMutation({
    mutationFn: (orderedIdsPayload: number[]) =>
      apiRequest<ProjectSummary[]>("/projects/reorder", {
        method: "POST",
        body: JSON.stringify({ orderedIds: orderedIdsPayload }),
      }),
    onSuccess: (updated) => {
      setOrderedIds(updated.map((item) => item.id));
      queryClient.setQueryData(["projects"], updated);
    },
    onError: () => setOrderedIds(null),
  });

  const dropOnCard = (targetId: number) => {
    if (draggingId == null || draggingId === targetId) {
      setDraggingId(null);
      setDragOverId(null);
      return;
    }
    const list = [...displayProjects];
    const from = list.findIndex((item) => item.id === draggingId);
    const to = list.findIndex((item) => item.id === targetId);
    if (from >= 0 && to >= 0) {
      const [moved] = list.splice(from, 1);
      list.splice(to, 0, moved);
      const ids = list.map((item) => item.id);
      setOrderedIds(ids);
      reorderProjects.mutate(ids);
    }
    setDraggingId(null);
    setDragOverId(null);
    dragJustEndedRef.current = true;
    window.setTimeout(() => {
      dragJustEndedRef.current = false;
    }, 150);
  };

  const [creating, setCreating] = useState(false);
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const createProject = useMutation({
    mutationFn: () =>
      apiRequest<ProjectDetail>("/projects", {
        method: "POST",
        body: JSON.stringify({
          key: key.trim().toUpperCase(),
          name: name.trim(),
          description: description.trim() || null,
        }),
      }),
    onSuccess: (project) => navigate(`/${project.key}/board`),
  });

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
        <section className="page-heading">
          <div>
            <p className="eyebrow">你的工作区</p>
            <h1>项目</h1>
            <p className="muted">选择项目进入看板，或新建一个项目开始规划。</p>
          </div>
          <button type="button" className="button primary" onClick={() => setCreating(true)}>
            新建项目
          </button>
        </section>

        {creating ? (
          <Modal
            title="新建项目"
            subtitle="创建后直接进入项目看板"
            wide
            onClose={() => setCreating(false)}
            footer={
              <>
                <button type="button" className="button ghost" onClick={() => setCreating(false)}>
                  取消
                </button>
                <button
                  type="submit"
                  form="create-project-form"
                  className="button primary"
                  disabled={createProject.isPending}
                >
                  {createProject.isPending ? "创建中…" : "创建并打开"}
                </button>
              </>
            }
          >
            {/* AP-124: 新建项目改为弹出框，避免内联表单挤压项目卡片列表 */}
            <form
              id="create-project-form"
              className="create-project"
              onSubmit={(event) => {
                event.preventDefault();
                if (key.trim() && name.trim()) createProject.mutate();
              }}
            >
              <div className="form-grid">
                <label className="field">
                  <span>项目标识</span>
                  <input
                    value={key}
                    maxLength={10}
                    placeholder="例如 MOBILE"
                    onChange={(event) => setKey(event.target.value.toUpperCase())}
                  />
                  <small className="muted">作为问题编号前缀，2-10 位大写字母或数字。</small>
                </label>
                <label className="field">
                  <span>项目名称</span>
                  <input
                    value={name}
                    maxLength={120}
                    placeholder="例如 移动端 App"
                    onChange={(event) => setName(event.target.value)}
                  />
                </label>
              </div>
              <label className="field">
                <span>项目描述</span>
                <textarea
                  rows={2}
                  value={description}
                  placeholder="一句话说明这个项目做什么（可选）"
                  onChange={(event) => setDescription(event.target.value)}
                />
              </label>
              {createProject.isError ? <p className="form-error">{(createProject.error as Error).message}</p> : null}
            </form>
          </Modal>
        ) : null}

        {isLoading ? <p className="muted">正在加载项目…</p> : null}
        {error ? <p className="form-error">{(error as Error).message}</p> : null}

        <div className="project-grid">
          {pagedProjects.map((project) => (
            <div
              key={project.id}
              className={`project-card${draggingId === project.id ? " is-dragging" : ""}${dragOverId === project.id ? " is-drag-over" : ""}`}
              role="link"
              tabIndex={0}
              draggable
              onDragStart={(event) => {
                setDraggingId(project.id);
                event.dataTransfer.effectAllowed = "move";
                event.dataTransfer.setData("text/plain", String(project.id));
              }}
              onDragOver={(event) => {
                event.preventDefault();
                event.dataTransfer.dropEffect = "move";
                if (dragOverId !== project.id) setDragOverId(project.id);
              }}
              onDragLeave={() => {
                if (dragOverId === project.id) setDragOverId(null);
              }}
              onDrop={(event) => {
                event.preventDefault();
                dropOnCard(project.id);
              }}
              onDragEnd={() => {
                setDraggingId(null);
                setDragOverId(null);
                dragJustEndedRef.current = true;
                window.setTimeout(() => {
                  dragJustEndedRef.current = false;
                }, 150);
              }}
              onClick={(event) => {
                // AP-86: 描述中的 git / URL 链接可独立点击，不触发卡片跳转。
                if ((event.target as HTMLElement).closest("a") || dragJustEndedRef.current) return;
                navigate(`/${project.key}/board`);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  navigate(`/${project.key}/board`);
                }
              }}
            >
              <div className="project-card-top">
                {/* AP-122: 首页项目卡片徽章改为与其他项目一致的 Key 文本徽章 */}
                <span className="project-key accent" style={projectAccentStyle(project.key)}>
                  {project.key}
                </span>
                <span className="project-member-count">
                  <StatIcon kind="members" />
                  <strong>{project.memberCount}</strong> 成员
                </span>
                <span className={`role-chip role-${project.myRole.toLowerCase()}`}>{ROLE_LABEL[project.myRole]}</span>
              </div>
              <div
                className="project-description muted clamp-2"
                dangerouslySetInnerHTML={{ __html: renderRichText(project.description) || "暂无描述" }}
              />
              <div className="project-stats">
                <span className="stat-todo">
                  <StatIcon kind="todo" />
                  <strong>{project.todoCount}</strong> {resolveDisplayStatusLabel(statusConfig, "Todo")}
                </span>
                <span className="stat-in-progress">
                  <StatIcon kind="progress" />
                  <strong>{project.inProgressCount}</strong> {resolveDisplayStatusLabel(statusConfig, "InProgress")}
                </span>
                <span className="stat-waiting-reply">
                  <StatIcon kind="progress" />
                  <strong>{project.waitingReplyCount ?? 0}</strong>{" "}
                  {resolveDisplayStatusLabel(statusConfig, "WaitingReply")}
                </span>
                <span className="stat-pending-release">
                  <StatIcon kind="progress" />
                  <strong>{project.pendingReleaseCount}</strong>{" "}
                  {resolveDisplayStatusLabel(statusConfig, "PendingRelease")}
                </span>
                <span className="stat-testing">
                  <StatIcon kind="progress" />
                  <strong>{project.testingCount ?? 0}</strong> {resolveDisplayStatusLabel(statusConfig, "Testing")}
                </span>
                <span className="stat-done">
                  <StatIcon kind="done" />
                  <strong>{project.doneCount}</strong> {resolveDisplayStatusLabel(statusConfig, "PendingReview")}
                </span>
                <span className="stat-close">
                  <StatIcon kind="close" />
                  <strong>{project.closeCount}</strong> {resolveDisplayStatusLabel(statusConfig, "Closed")}
                </span>
              </div>
              <div className="project-card-foot">
                {project.lead ? (
                  <span className="current-user">
                    <Avatar user={project.lead} size={20} />
                    <span>{project.lead.displayName}</span>
                  </span>
                ) : (
                  <span className="muted">未设置负责人</span>
                )}
                <span className="muted">打开看板 →</span>
              </div>
            </div>
          ))}
        </div>

        {!isLoading && displayProjects.length === 0 ? (
          <div className="empty-state">
            <h2>还没有项目</h2>
            <p className="muted">点击右上角「新建项目」开始；或换用演示账号查看预置的示例项目。</p>
          </div>
        ) : null}

        {totalPages > 1 ? (
          <nav className="projects-pagination" aria-label="项目分页">
            <span className="muted tiny">
              第 {startIndex + 1}–{Math.min(startIndex + PROJECT_PAGE_SIZE, totalProjects)} 个 / 共 {totalProjects}{" "}
              个项目
            </span>
            <div className="projects-pagination-actions">
              <button
                type="button"
                className="button ghost small"
                disabled={currentPage <= 1}
                onClick={() => setPage(currentPage - 1)}
              >
                上一页
              </button>
              {Array.from({ length: totalPages }, (_, index) => index + 1).map((number) => (
                <button
                  key={number}
                  type="button"
                  className={`button small ${number === currentPage ? "primary" : "ghost"}`}
                  aria-current={number === currentPage ? "page" : undefined}
                  onClick={() => setPage(number)}
                >
                  {number}
                </button>
              ))}
              <button
                type="button"
                className="button ghost small"
                disabled={currentPage >= totalPages}
                onClick={() => setPage(currentPage + 1)}
              >
                下一页
              </button>
            </div>
          </nav>
        ) : null}
      </main>
      <ScrollControls />
    </div>
  );
}
