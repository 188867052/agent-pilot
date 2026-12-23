import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { useProjects } from "../hooks/use-project-data";
import { ROLE_LABEL } from "../lib/enums";
import type { ProjectDetail, ProjectSummary } from "../lib/types";
import { Avatar } from "../components/avatar";
import { SiteSwitcher } from "../components/site-switcher";
import { projectAccentStyle } from "../lib/project-color";
import { renderRichText } from "../lib/rich-text";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import GlobalTabs from "../components/global-tabs";

type StatIconKind = "todo" | "progress" | "done" | "close" | "members";

function StatIcon({ kind }: { kind: StatIconKind }) {
  if (kind === "todo") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" strokeDasharray="2.5 2" />
      </svg>
    );
  }
  if (kind === "progress") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M8 4.5V8l2.5 1.5" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === "done") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="m5.2 8.2 1.9 1.9 3.7-4" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  if (kind === "close") {
    return (
      <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
        <rect x="2.2" y="2.8" width="11.6" height="3" rx="1" fill="none" stroke="currentColor" strokeWidth="1.4" />
        <path d="M3.4 5.8v6.3c0 .6.5 1.1 1.1 1.1h7c.6 0 1.1-.5 1.1-1.1V5.8M6.3 9.3h3.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
    );
  }
  return (
    <svg className="stat-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="6" cy="5.5" r="2.4" fill="none" stroke="currentColor" strokeWidth="1.4" />
      <path d="M2.2 13c.4-2.2 1.8-3.4 3.8-3.4s3.4 1.2 3.8 3.4" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
      <path d="M10.6 3.4a2.1 2.1 0 0 1 0 4.1M11.4 9.8c1.4.3 2.3 1.4 2.6 3.2" fill="none" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
    </svg>
  );
}

export default function ProjectsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const navigate = useNavigate();
  const { data: projects, isLoading, error } = useProjects();
  const queryClient = useQueryClient();

  /** AP-64: 首页项目卡片拖拽排序并持久化到后端。 */
  const [orderedProjects, setOrderedProjects] = useState<ProjectSummary[] | null>(null);
  const [draggingId, setDraggingId] = useState<number | null>(null);
  const [dragOverId, setDragOverId] = useState<number | null>(null);
  const dragJustEndedRef = useRef(false);
  useEffect(() => {
    if (projects && !orderedProjects) setOrderedProjects(projects);
  }, [projects, orderedProjects]);
  const displayProjects = orderedProjects ?? projects ?? [];

  /** AP-94: 首页汇总所有项目的 TODO / In Progress / Done 数量与 icon。 */
  const globalTotals = useMemo(() => {
    const rows = projects ?? [];
    return {
      todo: rows.reduce((sum, item) => sum + (item.todoCount ?? 0), 0),
      inProgress: rows.reduce((sum, item) => sum + (item.inProgressCount ?? 0), 0),
      done: rows.reduce((sum, item) => sum + (item.doneCount ?? 0), 0)
    };
  }, [projects]);

  const reorderProjects = useMutation({
    mutationFn: (orderedIds: number[]) =>
      apiRequest<ProjectSummary[]>("/projects/reorder", {
        method: "POST",
        body: JSON.stringify({ orderedIds })
      }),
    onSuccess: (updated) => {
      setOrderedProjects(updated);
      queryClient.setQueryData(["projects"], updated);
    },
    onError: () => setOrderedProjects(projects ?? null)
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
      setOrderedProjects(list);
      reorderProjects.mutate(list.map((item) => item.id));
    }
    setDraggingId(null);
    setDragOverId(null);
    dragJustEndedRef.current = true;
    window.setTimeout(() => { dragJustEndedRef.current = false; }, 150);
  };

  const [creating, setCreating] = useState(false);
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");

  const createProject = useMutation({
    mutationFn: () => apiRequest<ProjectDetail>("/projects", {
      method: "POST",
      body: JSON.stringify({ key: key.trim().toUpperCase(), name: name.trim(), description: description.trim() || null })
    }),
    onSuccess: (project) => navigate(`/p/${project.key}/board`)
  });

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          {/* AP-94 返工：全局状态统计放到「设置」右侧 */}
          <GlobalTabs
            stats={
              <div className="global-stats" aria-label="全局状态统计">
                <span className="stat-todo"><StatIcon kind="todo" /> {globalTotals.todo} TODO</span>
                <span className="stat-in-progress"><StatIcon kind="progress" /> {globalTotals.inProgress} In Progress</span>
                <span className="stat-done"><StatIcon kind="done" /> {globalTotals.done} Done</span>
              </div>
            }
          />
        </div>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>

      <main className="page-shell">
        <section className="page-heading">
          <div>
            <p className="eyebrow">你的工作区</p>
            <h1>项目</h1>
            <p className="muted">选择项目进入看板，或新建一个项目开始规划。</p>
          </div>
          <button type="button" className="button primary" onClick={() => setCreating((value) => !value)}>
            {creating ? "取消新建" : "新建项目"}
          </button>
        </section>

        {creating ? (
          <form
            className="panel create-project"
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
                <input value={name} maxLength={120} placeholder="例如 移动端 App" onChange={(event) => setName(event.target.value)} />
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
            <div className="form-actions">
              <button type="submit" className="button primary" disabled={createProject.isPending}>
                {createProject.isPending ? "创建中…" : "创建并打开"}
              </button>
            </div>
          </form>
        ) : null}

        {isLoading ? <p className="muted">正在加载项目…</p> : null}
        {error ? <p className="form-error">{(error as Error).message}</p> : null}

        <div className="project-grid">
          {displayProjects.map((project) => (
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
                window.setTimeout(() => { dragJustEndedRef.current = false; }, 150);
              }}
              onClick={(event) => {
                // AP-86: 描述中的 git / URL 链接可独立点击，不触发卡片跳转。
                if ((event.target as HTMLElement).closest("a") || dragJustEndedRef.current) return;
                navigate(`/p/${project.key}/board`);
              }}
              onKeyDown={(event) => {
                if (event.key === "Enter" || event.key === " ") {
                  event.preventDefault();
                  navigate(`/p/${project.key}/board`);
                }
              }}
            >
              <div className="project-card-top">
                <span className="project-key accent" style={projectAccentStyle(project.key)}>{project.key}</span>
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
                  <strong>{project.todoCount}</strong> TODO
                </span>
                <span className="stat-in-progress">
                  <StatIcon kind="progress" />
                  <strong>{project.inProgressCount}</strong> In Progress
                </span>
                <span className="stat-done">
                  <StatIcon kind="done" />
                  <strong>{project.doneCount}</strong> Done
                </span>
                <span className="stat-close">
                  <StatIcon kind="close" />
                  <strong>{project.closeCount}</strong> Closed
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
      </main>
      <ScrollControls />
    </div>
  );
}
