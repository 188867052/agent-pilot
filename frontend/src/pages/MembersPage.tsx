import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { useParams } from "react-router-dom";
import { apiRequest } from "../api";
import { Avatar } from "../components/avatar";
import { useConfirm } from "../components/confirm-provider";
import { useProject, useProjectMembers, useRefreshProject } from "../hooks/use-project-data";
import { ROLE_LABEL, ROLES } from "../lib/enums";
import { formatRelative } from "../lib/format";
import type { ProjectRole } from "../lib/types";

/** AP-275：项目设置内的成员面板，按管理员/成员/只读功能分组展示。 */
export function MembersPanel({ projectKey }: { projectKey: string }) {
  const { data: project } = useProject(projectKey);
  const { data: members, isLoading } = useProjectMembers(projectKey);
  const refreshProject = useRefreshProject(projectKey);
  const confirm = useConfirm();
  const isAdmin = project?.myRole === "Admin";
  const memberRows = Array.isArray(members) ? members : [];
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ProjectRole>("Member");

  const addMember = useMutation({
    mutationFn: (payload: { email: string; role: ProjectRole }) =>
      apiRequest(`/projects/${projectKey}/members`, { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => {
      setEmail("");
      setRole("Member");
      refreshProject();
    },
  });
  const updateRole = useMutation({
    mutationFn: (payload: { userId: number; role: ProjectRole }) =>
      apiRequest(`/projects/${projectKey}/members/${payload.userId}`, {
        method: "PATCH",
        body: JSON.stringify({ role: payload.role }),
      }),
    onSuccess: refreshProject,
  });
  const removeMember = useMutation({
    mutationFn: (userId: number) => apiRequest(`/projects/${projectKey}/members/${userId}`, { method: "DELETE" }),
    onSuccess: refreshProject,
  });

  const groups: { role: ProjectRole; title: string; description: string }[] = [
    { role: "Admin", title: "管理员", description: "管理项目信息、工作流与成员" },
    { role: "Member", title: "成员", description: "创建和编辑问题、发表评论" },
    { role: "Viewer", title: "只读成员", description: "查看项目与问题，不可修改" },
  ];

  return (
    <section className="panel members-settings" id="members">
      <header className="panel-header">
        <div>
          <h2>项目成员</h2>
          <p className="muted">按功能角色分组管理项目成员。</p>
        </div>
      </header>
      {isAdmin ? (
        <form
          className="panel member-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (email.trim()) addMember.mutate({ email: email.trim(), role });
          }}
        >
          <label className="field grow">
            <span>通过邮箱添加成员</span>
            <input
              type="email"
              value={email}
              placeholder="name@example.com"
              onChange={(event) => setEmail(event.target.value)}
            />
          </label>
          <label className="field">
            <span>角色</span>
            <select value={role} onChange={(event) => setRole(event.target.value as ProjectRole)}>
              {ROLES.map((item) => (
                <option key={item} value={item}>
                  {ROLE_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="button primary" disabled={!email.trim() || addMember.isPending}>
            {addMember.isPending ? "添加中…" : "添加成员"}
          </button>
          {addMember.isError ? <p className="form-error">{(addMember.error as Error).message}</p> : null}
        </form>
      ) : null}
      {isLoading ? <p className="muted">加载中…</p> : null}
      <div className="member-role-groups">
        {groups.map((group) => {
          const rows = memberRows.filter((member) => member.role === group.role);
          return (
            <section className="member-role-group" key={group.role}>
              <header>
                <h3>
                  {group.title} <span className="muted">{rows.length}</span>
                </h3>
                <p className="muted tiny">{group.description}</p>
              </header>
              <div className="member-card-grid">
                {rows.map((member) => (
                  <article className="member-card" key={member.user.id}>
                    <div className="member-card-person">
                      <Avatar user={member.user} size={34} role={ROLE_LABEL[member.role]} />
                      <div>
                        <strong>{member.user.displayName}</strong>
                        <p className="muted tiny">{member.user.email}</p>
                      </div>
                    </div>
                    <div className="member-card-meta">
                      <span className="muted tiny">加入于 {formatRelative(member.joinedAtUtc)}</span>
                      {project?.lead?.id === member.user.id ? <span className="leader-chip">负责人</span> : null}
                    </div>
                    {isAdmin ? (
                      <div className="member-card-actions">
                        <select
                          aria-label={`${member.user.displayName} 的角色`}
                          value={member.role}
                          onChange={(event) =>
                            updateRole.mutate({ userId: member.user.id, role: event.target.value as ProjectRole })
                          }
                        >
                          {ROLES.map((item) => (
                            <option key={item} value={item}>
                              {ROLE_LABEL[item]}
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          className="link-button danger"
                          onClick={async () => {
                            if (
                              await confirm({
                                message: `将 ${member.user.displayName} 移出项目？其名下问题会变为未分配。`,
                                danger: true,
                                confirmLabel: "移出项目",
                              })
                            )
                              removeMember.mutate(member.user.id);
                          }}
                        >
                          移出
                        </button>
                      </div>
                    ) : (
                      <span className={`role-chip role-${member.role.toLowerCase()}`}>{ROLE_LABEL[member.role]}</span>
                    )}
                  </article>
                ))}
                {rows.length === 0 ? <p className="muted member-group-empty">暂无{group.title}</p> : null}
              </div>
            </section>
          );
        })}
      </div>
      {updateRole.isError ? <p className="form-error">{(updateRole.error as Error).message}</p> : null}
      {removeMember.isError ? <p className="form-error">{(removeMember.error as Error).message}</p> : null}
    </section>
  );
}

/** 兼容旧路由直达；正式入口已迁移到项目设置。 */
export default function MembersPage() {
  const { projectKey = "" } = useParams();
  return <MembersPanel projectKey={projectKey} />;
}
