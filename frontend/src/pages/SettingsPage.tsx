import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { projectQueryKey, useProject, useRefreshProject } from "../hooks/use-project-data";
import { defaultStatusDisplayName, STATUS_CATEGORIES } from "../lib/status-config";
import { useConfirm } from "../components/confirm-provider";
import { RichTextEditor } from "../components/rich-text-editor";
import { MembersPanel } from "./MembersPage";
import type { ColumnCategory, ColumnDto } from "../lib/types";

export default function SettingsPage() {
  const { projectKey = "" } = useParams();
  const { data: project } = useProject(projectKey);
  const refreshProject = useRefreshProject(projectKey);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const confirm = useConfirm();
  const isAdmin = project?.myRole === "Admin";

  const [keyDraft, setKeyDraft] = useState("");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [leadId, setLeadId] = useState<number | "">("");
  const [autoMergeAndDeploy, setAutoMergeAndDeploy] = useState(true);
  const [autoNotice, setAutoNotice] = useState("");
  const [notice, setNotice] = useState("");

  const [newColumn, setNewColumn] = useState("");
  const [newCategory, setNewCategory] = useState<ColumnCategory>("Todo");
  const [newWip, setNewWip] = useState("");

  useEffect(() => {
    if (!project) return;
    setKeyDraft(project.key);
    setName(project.name);
    setDescription(project.description ?? "");
    setLeadId(project.lead?.id ?? "");
    setAutoMergeAndDeploy(project.autoMergeAndDeploy ?? true);
  }, [project?.id, project?.key, project?.name, project?.description, project?.lead?.id, project?.autoMergeAndDeploy]);

  const nextKey = keyDraft.trim().toUpperCase();
  const keyValid = /^[A-Z][A-Z0-9]{0,9}$/.test(nextKey);

  const saveProject = useMutation({
    mutationFn: () =>
      apiRequest(`/projects/${projectKey}`, {
        method: "PUT",
        body: JSON.stringify({
          key: nextKey,
          name,
          description: description || null,
          leadUserId: leadId === "" ? null : Number(leadId),
          autoMergeAndDeploy
        })
      }),
    onSuccess: () => {
      // TANKBATTLE-30: 项目标识变更后 URL 里的 key 同步切换，避免停留在已失效的旧地址。
      if (nextKey !== projectKey) {
        queryClient.invalidateQueries({ queryKey: projectQueryKey(projectKey) });
        queryClient.invalidateQueries({ queryKey: ["projects"] });
        navigate(`/${nextKey}/settings`, { replace: true });
        return;
      }
      setNotice("项目信息已保存");
      refreshProject();
    }
  });

  const saveAutoExecute = useMutation({
    // AP-193: 勾选/取消即自动保存。其余字段一律提交服务端当前值（不用输入框草稿），
    // 避免把用户尚未点「保存」的基本信息一并写库。
    mutationFn: (enabled: boolean) =>
      apiRequest(`/projects/${projectKey}`, {
        method: "PUT",
        body: JSON.stringify({
          name: project?.name,
          description: project?.description ?? null,
          leadUserId: project?.lead?.id ?? null,
          autoMergeAndDeploy: enabled
        })
      }),
    onSuccess: (saved) => {
      // 用服务端回包直接确认开关状态，避免刷新往返期间界面闪回旧值。
      setAutoMergeAndDeploy(saved?.autoMergeAndDeploy ?? autoMergeAndDeploy);
      setAutoNotice("自动执行设置已保存");
      refreshProject();
    },
    // 保存失败回滚到服务端真实值，界面不留假的开关状态。
    onError: () => setAutoMergeAndDeploy(project?.autoMergeAndDeploy ?? true)
  });

  const createColumn = useMutation({
    mutationFn: () =>
      apiRequest(`/projects/${projectKey}/columns`, {
        method: "POST",
        body: JSON.stringify({ name: newColumn.trim(), category: newCategory, wipLimit: newWip === "" ? null : Number(newWip) })
      }),
    onSuccess: () => {
      setNewColumn("");
      setNewWip("");
      refreshProject();
    }
  });

  const removeColumn = useMutation({
    mutationFn: (columnId: number) => apiRequest(`/projects/${projectKey}/columns/${columnId}`, { method: "DELETE" }),
    onSuccess: refreshProject
  });

  const reorderColumns = useMutation({
    mutationFn: (orderedIds: number[]) =>
      apiRequest(`/projects/${projectKey}/columns/reorder`, { method: "POST", body: JSON.stringify({ orderedIds }) }),
    onSuccess: refreshProject
  });

  const columns = [...(project?.columns ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);

  const moveColumn = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= columns.length) return;
    const orderedIds = columns.map((column) => column.id);
    [orderedIds[index], orderedIds[target]] = [orderedIds[target], orderedIds[index]];
    reorderColumns.mutate(orderedIds);
  };

  return (
    <div className="settings-page">
      <section className="page-heading compact">
        <div>
          <p className="eyebrow">设置</p>
          <h1>项目设置</h1>
          <p className="muted">项目信息与工作流列。列即状态，调整顺序后看板会同步变化。</p>
        </div>
      </section>

      {!isAdmin ? <p className="notice">只有项目管理员可以修改设置，当前为只读视图。</p> : null}

      <section className="panel">
        <header className="panel-header">
          <h2>基本信息</h2>
        </header>
        <form
          className="form-stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (name.trim() && keyValid) saveProject.mutate();
          }}
        >
          <div className="form-grid">
            <label className="field">
              <span>项目标识</span>
              <input
                value={isAdmin ? keyDraft : project?.key ?? ""}
                readOnly={!isAdmin}
                maxLength={10}
                placeholder="1-10 位大写字母或数字"
                onChange={(event) => setKeyDraft(event.target.value.toUpperCase())}
              />
              {isAdmin ? <span className="muted tiny">修改后 issue 编号同步变为「新标识-序号」。</span> : null}
            </label>
            <label className="field">
              <span>项目名称</span>
              <input value={name} readOnly={!isAdmin} onChange={(event) => setName(event.target.value)} />
            </label>
            <label className="field">
              <span>负责人</span>
              <select value={leadId} disabled={!isAdmin} onChange={(event) => setLeadId(event.target.value === "" ? "" : Number(event.target.value))}>
                <option value="">未设置</option>
                {project?.members.map((member) => (
                  <option key={member.user.id} value={member.user.id}>
                    {member.user.displayName}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <div className="field">
            <span>项目描述</span>
            {project ? (
              <RichTextEditor
                key={project.id}
                value={description}
                onChange={setDescription}
                placeholder="一句话说明这个项目做什么（可选，支持富文本与截图）"
                ariaLabel="项目描述编辑器"
                readOnly={!isAdmin}
                disableImages
              />
            ) : (
              <div className="rich-editor"><p className="muted rich-hint">正在加载项目描述…</p></div>
            )}
          </div>
          {saveProject.isError ? <p className="form-error">{(saveProject.error as Error).message}</p> : null}
          {notice ? <p className="form-success">{notice}</p> : null}
          {isAdmin ? (
            <div className="form-actions">
              <button type="submit" className="button primary" disabled={saveProject.isPending || !keyValid}>
                {saveProject.isPending ? "保存中…" : "保存"}
              </button>
            </div>
          ) : null}
        </form>
      </section>

      {/* AP-75: 项目级自动执行开关（默认开启），关闭时 agent 只留分支不自动合并部署。
          AP-193: 去掉「保存」按钮，勾选/取消即自动保存。 */}
      <section className="panel">
        <header className="panel-header">
          <h2>自动执行</h2>
        </header>
        <div className="form-stack">
          <label className="checkbox-field">
            <input
              type="checkbox"
              checked={autoMergeAndDeploy}
              disabled={!isAdmin || saveAutoExecute.isPending}
              onChange={(event) => {
                const enabled = event.target.checked;
                setAutoMergeAndDeploy(enabled);
                setAutoNotice("");
                if (isAdmin) saveAutoExecute.mutate(enabled);
              }}
            />
            <span>自动 merge 代码并部署</span>
          </label>
          <p className="muted tiny">关闭时，agent 只把代码留在分支上，不自动合并与部署。修改后立即保存，无需点击按钮。</p>
          {saveAutoExecute.isPending ? <p className="muted tiny">保存中…</p> : null}
          {saveAutoExecute.isError ? <p className="form-error">{(saveAutoExecute.error as Error).message}</p> : null}
          {autoNotice ? <p className="form-success">{autoNotice}</p> : null}
        </div>
      </section>

      <section className="panel">
        <header className="panel-header">
          <h2>工作流列</h2>
          <span className="muted tiny">类别决定问题是否算「已完成」</span>
        </header>

        <div className="column-settings">
          {columns.map((column, index) => (
            <ColumnRow
              key={column.id}
              projectKey={projectKey}
              column={column}
              canEdit={isAdmin}
              isFirst={index === 0}
              isLast={index === columns.length - 1}
              onMove={(direction) => moveColumn(index, direction)}
              onRemove={async () => {
                if (await confirm({ message: `删除列「${column.name}」？该列的问题会移动到第一列。`, danger: true, confirmLabel: "删除列" })) {
                  removeColumn.mutate(column.id);
                }
              }}
              onSaved={refreshProject}
            />
          ))}
        </div>

        {isAdmin ? (
          <form
            className="column-add"
            onSubmit={(event) => {
              event.preventDefault();
              if (newColumn.trim()) createColumn.mutate();
            }}
          >
            <input value={newColumn} placeholder="新列名称，例如 QA 验证" onChange={(event) => setNewColumn(event.target.value)} />
            <select value={newCategory} onChange={(event) => setNewCategory(event.target.value as ColumnCategory)}>
              {STATUS_CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {defaultStatusDisplayName(category)}
                </option>
              ))}
            </select>
            <input
              type="number"
              min={1}
              max={50}
              placeholder="WIP 上限"
              value={newWip}
              onChange={(event) => setNewWip(event.target.value)}
            />
            <button type="submit" className="button primary" disabled={!newColumn.trim() || createColumn.isPending}>
              添加列
            </button>
          </form>
        ) : null}

        {createColumn.isError ? <p className="form-error">{(createColumn.error as Error).message}</p> : null}
        {removeColumn.isError ? <p className="form-error">{(removeColumn.error as Error).message}</p> : null}
        {reorderColumns.isError ? <p className="form-error">{(reorderColumns.error as Error).message}</p> : null}
      </section>
      <MembersPanel projectKey={projectKey} />
    </div>
  );
}

interface ColumnRowProps {
  projectKey: string;
  column: ColumnDto;
  canEdit: boolean;
  isFirst: boolean;
  isLast: boolean;
  onMove: (direction: -1 | 1) => void;
  onRemove: () => void;
  onSaved: () => void;
}

function ColumnRow({ projectKey, column, canEdit, isFirst, isLast, onMove, onRemove, onSaved }: ColumnRowProps) {
  const [name, setName] = useState(column.name);
  const [category, setCategory] = useState<ColumnCategory>(column.category);
  const [wip, setWip] = useState(column.wipLimit == null ? "" : String(column.wipLimit));

  useEffect(() => {
    setName(column.name);
    setCategory(column.category);
    setWip(column.wipLimit == null ? "" : String(column.wipLimit));
  }, [column.id, column.name, column.category, column.wipLimit]);

  const save = useMutation({
    mutationFn: () =>
      apiRequest(`/projects/${projectKey}/columns/${column.id}`, {
        method: "PATCH",
        body: JSON.stringify({
          name,
          category,
          wipLimit: wip === "" ? null : Number(wip)
        })
      }),
    onSuccess: onSaved
  });

  const dirty = name !== column.name || category !== column.category || wip !== (column.wipLimit == null ? "" : String(column.wipLimit));

  return (
    <div className="column-row">
      <div className="column-row-order">
        <button type="button" className="icon-button" disabled={!canEdit || isFirst} title="上移" onClick={() => onMove(-1)}>
          ↑
        </button>
        <button type="button" className="icon-button" disabled={!canEdit || isLast} title="下移" onClick={() => onMove(1)}>
          ↓
        </button>
      </div>
      <input value={name} readOnly={!canEdit} onChange={(event) => setName(event.target.value)} />
      <select value={category} disabled={!canEdit} onChange={(event) => setCategory(event.target.value as ColumnCategory)}>
        {STATUS_CATEGORIES.map((item) => (
          <option key={item} value={item}>
            {defaultStatusDisplayName(item)}
          </option>
        ))}
      </select>
      <input
        type="number"
        min={1}
        max={50}
        placeholder="WIP"
        value={wip}
        readOnly={!canEdit}
        onChange={(event) => setWip(event.target.value)}
      />
      {canEdit ? (
        <>
          <button type="button" className="button small" disabled={!dirty || save.isPending} onClick={() => save.mutate()}>
            {save.isPending ? "保存中…" : "保存"}
          </button>
          <button type="button" className="button ghost small danger" onClick={onRemove}>
            删除
          </button>
        </>
      ) : null}
      {save.isError ? <span className="form-error inline">{(save.error as Error).message}</span> : null}
    </div>
  );
}
