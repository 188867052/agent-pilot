import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { apiRequest, apiUpload } from "../api";
import { useAuth } from "../app-context";
import { useProjects } from "../hooks/use-project-data";
import { ROLE_LABEL } from "../lib/enums";
import type { ProjectDetail } from "../lib/types";
import { Avatar } from "../components/avatar";
import { SiteSwitcher } from "../components/site-switcher";
import UserBadge from "../components/user-badge";

export default function ProjectsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const navigate = useNavigate();
  const { data: projects, isLoading, error } = useProjects();

  const [creating, setCreating] = useState(false);
  const [key, setKey] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [files, setFiles] = useState<File[]>([]);

  const createProject = useMutation({
    mutationFn: async () => {
      const created = await apiRequest<ProjectDetail>("/projects", {
        method: "POST",
        body: JSON.stringify({ key: key.trim().toUpperCase(), name: name.trim(), description: description.trim() || null })
      });
      // JIRA-50: 新建项目时一并上传所选附件；上传失败会提示用户到项目设置页补传。
      for (const file of files) {
        const formData = new FormData();
        formData.append("file", file);
        await apiUpload(`/projects/${created.key}/attachments`, formData);
      }
      return created;
    },
    onSuccess: (project) => navigate(`/p/${project.key}/board`)
  });

  return (
    <div className="app-shell">
      <header className="app-header">
        <SiteSwitcher />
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
            <div className="field">
              <span>项目附件（可选）</span>
              <input
                type="file"
                multiple
                aria-label="选择项目附件"
                onChange={(event) => {
                  const picked = Array.from(event.target.files ?? []);
                  setFiles((current) => {
                    const seen = new Set(current.map((file) => `${file.name}:${file.size}:${file.lastModified}`));
                    return [...current, ...picked.filter((file) => !seen.has(`${file.name}:${file.size}:${file.lastModified}`))];
                  });
                  event.target.value = "";
                }}
              />
              <small className="muted">可一次选择多个文件，每个不超过 10 MB；创建项目后自动上传。</small>
              {files.length > 0 ? (
                <ul className="project-file-list">
                  {files.map((file, index) => (
                    <li key={`${file.name}:${file.size}:${index}`}>
                      <span>{file.name}</span>
                      <button
                        type="button"
                        className="link-button"
                        aria-label={`移除 ${file.name}`}
                        onClick={() => setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                      >
                        移除
                      </button>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
            {createProject.isError ? <p className="form-error">{(createProject.error as Error).message}（项目可能已创建，可到「设置 → 项目附件」补传）</p> : null}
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
          {(projects ?? []).map((project) => (
            <Link key={project.id} to={`/p/${project.key}/board`} className="project-card">
              <div className="project-card-top">
                <span className="project-key">{project.key}</span>
                <span className={`role-chip role-${project.myRole.toLowerCase()}`}>{ROLE_LABEL[project.myRole]}</span>
              </div>
              <p className="muted clamp-2">{project.description ?? "暂无描述"}</p>
              <div className="project-stats">
                <span>
                  <strong>{project.issueCount}</strong> 问题
                </span>
                <span>
                  <strong>{project.todoCount}</strong> TODO
                </span>
                <span>
                  <strong>{project.inProgressCount}</strong> In Progress
                </span>
                <span>
                  <strong>{project.doneCount}</strong> Done
                </span>
                <span>
                  <strong>{project.memberCount}</strong> 成员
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
            </Link>
          ))}
        </div>

        {!isLoading && (projects ?? []).length === 0 ? (
          <div className="empty-state">
            <h2>还没有项目</h2>
            <p className="muted">点击右上角「新建项目」开始；或换用演示账号查看预置的示例项目。</p>
          </div>
        ) : null}
      </main>
    </div>
  );
}
