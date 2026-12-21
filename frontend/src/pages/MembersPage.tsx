import { useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useProject, useProjectMembers, useRefreshProject, useUsers } from "../hooks/use-project-data";
import { ROLE_LABEL, ROLES } from "../lib/enums";
import { formatRelative } from "../lib/format";
import type { ProjectRole } from "../lib/types";
import { Avatar } from "../components/avatar";
import { useConfirm } from "../components/confirm-provider";

export default function MembersPage() {
  const { projectKey = "" } = useParams();
  const { data: project } = useProject(projectKey);
  const { data: members, isLoading } = useProjectMembers(projectKey);
  const { data: users } = useUsers();
  const refreshProject = useRefreshProject(projectKey);
  const confirm = useConfirm();

  const isAdmin = project?.myRole === "Admin";
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<ProjectRole>("Member");

  const addMember = useMutation({
    mutationFn: (payload: { email: string; role: ProjectRole }) =>
      apiRequest(`/projects/${projectKey}/members`, { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: () => {
      setEmail("");
      setRole("Member");
      refreshProject();
    }
  });

  const updateRole = useMutation({
    mutationFn: (payload: { userId: number; role: ProjectRole }) =>
      apiRequest(`/projects/${projectKey}/members/${payload.userId}`, {
        method: "PATCH",
        body: JSON.stringify({ role: payload.role })
      }),
    onSuccess: refreshProject
  });

  const removeMember = useMutation({
    mutationFn: (userId: number) => apiRequest(`/projects/${projectKey}/members/${userId}`, { method: "DELETE" }),
    onSuccess: refreshProject
  });

  const memberIds = new Set((members ?? []).map((member) => member.user.id));
  const candidates = (users ?? []).filter((user) => !memberIds.has(user.id));

  return (
    <div className="members-page">
      <section className="page-heading compact">
        <div>
          <p className="eyebrow">协作</p>
          <h1>项目成员</h1>
          <p className="muted">管理员可以添加成员、调整角色；只读成员无法修改问题。</p>
        </div>
      </section>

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
              list="known-users"
              value={email}
              placeholder="teammate@jira.local"
              onChange={(event) => setEmail(event.target.value)}
            />
            <datalist id="known-users">
              {candidates.map((user) => (
                <option key={user.id} value={user.email}>
                  {user.displayName}
                </option>
              ))}
            </datalist>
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

      {candidates.length > 0 && isAdmin ? (
        <div className="quick-add">
          <span className="muted tiny">快速添加：</span>
          {candidates.map((user) => (
            <button key={user.id} type="button" className="chip" onClick={() => addMember.mutate({ email: user.email, role: "Member" })}>
              + {user.displayName}
            </button>
          ))}
        </div>
      ) : null}

      <div className="table-wrap panel">
        <table className="member-table">
          <thead>
            <tr>
              <th>成员</th>
              <th>邮箱</th>
              <th>角色</th>
              <th>加入时间</th>
              {isAdmin ? <th className="col-actions">操作</th> : null}
            </tr>
          </thead>
          <tbody>
            {(members ?? []).map((member) => (
              <tr key={member.user.id}>
                <td>
                  <span className="current-user">
                    <Avatar user={member.user} size={28} />
                    <strong>{member.user.displayName}</strong>
                    {project?.lead?.id === member.user.id ? <span className="leader-chip">负责人</span> : null}
                  </span>
                </td>
                <td className="muted">{member.user.email}</td>
                <td>
                  {isAdmin ? (
                    <select
                      value={member.role}
                      onChange={(event) => updateRole.mutate({ userId: member.user.id, role: event.target.value as ProjectRole })}
                    >
                      {ROLES.map((item) => (
                        <option key={item} value={item}>
                          {ROLE_LABEL[item]}
                        </option>
                      ))}
                    </select>
                  ) : (
                    <span className={`role-chip role-${member.role.toLowerCase()}`}>{ROLE_LABEL[member.role]}</span>
                  )}
                </td>
                <td className="muted tiny">{formatRelative(member.joinedAtUtc)}</td>
                {isAdmin ? (
                  <td>
                    <button
                      type="button"
                      className="link-button danger"
                      onClick={async () => {
                        if (await confirm({ message: `将 ${member.user.displayName} 移出项目？其名下问题会变为未分配。`, danger: true, confirmLabel: "移出项目" })) {
                          removeMember.mutate(member.user.id);
                        }
                      }}
                    >
                      移出项目
                    </button>
                  </td>
                ) : null}
              </tr>
            ))}
          </tbody>
        </table>
        {isLoading ? <p className="muted">加载中…</p> : null}
      </div>

      {updateRole.isError ? <p className="form-error">{(updateRole.error as Error).message}</p> : null}
      {removeMember.isError ? <p className="form-error">{(removeMember.error as Error).message}</p> : null}
    </div>
  );
}
