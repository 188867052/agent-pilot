import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useAuth } from "../app-context";
import { projectQueryKey, useProjects } from "../hooks/use-project-data";
import { ROLE_LABEL } from "../lib/enums";
import { projectAccentStyle } from "../lib/project-color";
import { SiteSwitcher } from "../components/site-switcher";
import GlobalTabs from "../components/global-tabs";
import { ApKeyBadge } from "../components/robot-icon";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";

/** AP-89 返工: 未选择项目时的全局设置，集中查看与调整所有项目的自动执行开关。 */
export default function GlobalSettingsPage() {
  const { user, accountEmail, signOut } = useAuth();
  const { data: projects, isLoading, error } = useProjects();
  const queryClient = useQueryClient();
  const [drafts, setDrafts] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState("");

  useEffect(() => {
    if (!projects) return;
    setDrafts((current) => {
      const next: Record<string, boolean> = {};
      projects.forEach((project) => {
        next[project.key] = current[project.key] ?? (project.autoMergeAndDeploy ?? true);
      });
      return next;
    });
  }, [projects]);

  const saveAutoExecute = useMutation({
    mutationFn: (projectKey: string) => {
      const project = (projects ?? []).find((item) => item.key === projectKey);
      if (!project) throw new Error("项目不存在");
      return apiRequest(`/projects/${projectKey}`, {
        method: "PUT",
        body: JSON.stringify({
          name: project.name,
          description: project.description || null,
          leadUserId: project.lead?.id ?? null,
          autoMergeAndDeploy: drafts[projectKey] ?? true
        })
      });
    },
    onSuccess: (_data, projectKey) => {
      setNotice(`${projectKey} 自动执行设置已保存`);
      queryClient.invalidateQueries({ queryKey: projectQueryKey(projectKey) });
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    }
  });

  const isDirty = (projectKey: string, current: boolean) =>
    drafts[projectKey] !== undefined && drafts[projectKey] !== current;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          <GlobalTabs />
        </div>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
      </header>
      <main className="page-shell">
        <section className="page-heading compact">
          <div>
            <p className="eyebrow">全局设置</p>
            <h1>项目设置总览</h1>
            <p className="muted">集中查看所有项目的自动执行开关与角色，可直达单个项目设置。</p>
          </div>
        </section>

        {isLoading ? <p className="muted">正在加载项目设置…</p> : null}
        {error ? <p className="form-error">{(error as Error).message}</p> : null}
        {notice ? <p className="form-success">{notice}</p> : null}
        {saveAutoExecute.isError ? <p className="form-error">{(saveAutoExecute.error as Error).message}</p> : null}

        <section className="panel">
          <div className="table-wrap">
            <table className="all-issues-table" aria-label="全局项目设置">
              <thead>
                <tr>
                  <th>项目</th>
                  <th>角色</th>
                  <th>自动执行</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {(projects ?? []).map((project) => {
                  const current = project.autoMergeAndDeploy ?? true;
                  const isAdmin = project.myRole === "Admin";
                  const checked = drafts[project.key] ?? current;
                  const dirty = isDirty(project.key, current);
                  return (
                    <tr key={project.id}>
                      <td>
                        <ApKeyBadge projectKey={project.key} accentStyle={projectAccentStyle(project.key)} />{" "}
                        <span>{project.name}</span>
                      </td>
                      <td>{ROLE_LABEL[project.myRole]}</td>
                      <td>
                        <label className="checkbox">
                          <input
                            type="checkbox"
                            aria-label={`${project.key} 自动执行`}
                            checked={checked}
                            disabled={!isAdmin || saveAutoExecute.isPending}
                            onChange={(event) => setDrafts((prev) => ({ ...prev, [project.key]: event.target.checked }))}
                          />
                          <span>{checked ? "自动 merge 代码并部署" : "仅分支不自动部署"}</span>
                        </label>
                      </td>
                      <td>
                        <div className="heading-actions">
                          {isAdmin && dirty ? (
                            <button
                              type="button"
                              className="button primary small"
                              disabled={saveAutoExecute.isPending}
                              onClick={() => saveAutoExecute.mutate(project.key)}
                            >
                              保存
                            </button>
                          ) : null}
                          <Link className="button ghost small" to={`/p/${project.key}/settings`}>项目设置</Link>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </section>
      </main>
      <ScrollControls />
    </div>
  );
}
