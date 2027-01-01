import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { apiRequest } from "../api";
import { useConfirm } from "../components/confirm-provider";
import { RichTextEditor } from "../components/rich-text-editor-loader";
import { projectQueryKey, useProject, useRefreshProject } from "../hooks/use-project-data";
import { defaultStatusDisplayName, STATUS_CATEGORIES } from "../lib/status-config";
import type { ColumnCategory, ColumnDto } from "../lib/types";
import { MembersPanel } from "../pages/MembersPage";

/** AP-264：默认 release 环境的常用候选项（输入框支持自由填写其他环境名）。 */
const RELEASE_ENVIRONMENT_SUGGESTIONS = ["生产环境", "预发环境", "测试环境", "开发环境"];

interface ProjectSettingsPanelProps {
  projectKey: string;
  /** AP-264：内嵌到全局设置「项目设置」页签时使用；项目标识被改名后由外层同步选中的项目，而不是跳走。 */
  onProjectKeyChange?: (nextKey: string) => void;
}

/**
 * AP-275 / AP-264：项目设置内容（基本信息 / 自动执行 / 默认 release 环境 / 工作流列 / 项目成员）。
 * 既用于独立的 /:projectKey/settings 页面，也内嵌在全局设置的「项目设置」页签里（不新开页面）。
 */
export function ProjectSettingsPanel({ projectKey, onProjectKeyChange }: ProjectSettingsPanelProps) {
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
  const [releaseEnvironment, setReleaseEnvironment] = useState("");
  const [environmentNotice, setEnvironmentNotice] = useState("");
  const [documentationUrl, setDocumentationUrl] = useState("");
  const [documentationNotice, setDocumentationNotice] = useState("");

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
    setReleaseEnvironment(project.defaultReleaseEnvironment ?? "");
    setDocumentationUrl(project.documentationUrl ?? "");
  }, [
    project?.id,
    project?.key,
    project?.name,
    project?.description,
    project?.lead?.id,
    project?.autoMergeAndDeploy,
    project?.defaultReleaseEnvironment,
    project?.documentationUrl,
  ]);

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
          autoMergeAndDeploy,
        }),
      }),
    onSuccess: () => {
      // TANKBATTLE-30: 项目标识变更后 URL 里的 key 同步切换，避免停留在已失效的旧地址。
      if (nextKey !== projectKey) {
        queryClient.invalidateQueries({ queryKey: projectQueryKey(projectKey) });
        queryClient.invalidateQueries({ queryKey: ["projects"] });
        if (onProjectKeyChange) {
          setNotice("项目信息已保存");
          onProjectKeyChange(nextKey);
        } else {
          navigate(`/${nextKey}/settings`, { replace: true });
        }
        return;
      }
      setNotice("项目信息已保存");
      refreshProject();
    },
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
          autoMergeAndDeploy: enabled,
        }),
      }),
    onSuccess: (saved) => {
      // 用服务端回包直接确认开关状态，避免刷新往返期间界面闪回旧值。
      setAutoMergeAndDeploy(saved?.autoMergeAndDeploy ?? autoMergeAndDeploy);
      setAutoNotice("自动执行设置已保存");
      refreshProject();
    },
    // 保存失败回滚到服务端真实值，界面不留假的开关状态。
    onError: () => setAutoMergeAndDeploy(project?.autoMergeAndDeploy ?? true),
  });

  // AP-264：默认 release 环境（项目级），显式点击保存；提交服务端当前值，不带上其他未保存的草稿。
  const saveReleaseEnvironment = useMutation({
    mutationFn: () =>
      apiRequest<{ defaultReleaseEnvironment?: string | null }>(`/projects/${projectKey}`, {
        method: "PUT",
        body: JSON.stringify({
          name: project?.name,
          description: project?.description ?? null,
          leadUserId: project?.lead?.id ?? null,
          autoMergeAndDeploy: project?.autoMergeAndDeploy ?? true,
          defaultReleaseEnvironment: releaseEnvironment.trim(),
        }),
      }),
    onSuccess: (saved) => {
      setReleaseEnvironment(saved?.defaultReleaseEnvironment ?? releaseEnvironment.trim());
      setEnvironmentNotice("默认 release 环境已保存");
      refreshProject();
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });

  const createColumn = useMutation({
    mutationFn: () =>
      apiRequest(`/projects/${projectKey}/columns`, {
        method: "POST",
        body: JSON.stringify({
          name: newColumn.trim(),
          category: newCategory,
          wipLimit: newWip === "" ? null : Number(newWip),
        }),
      }),
    onSuccess: () => {
      setNewColumn("");
      setNewWip("");
      refreshProject();
    },
  });

  const removeColumn = useMutation({
    mutationFn: (columnId: number) => apiRequest(`/projects/${projectKey}/columns/${columnId}`, { method: "DELETE" }),
    onSuccess: refreshProject,
  });

  const reorderColumns = useMutation({
    mutationFn: (orderedIds: number[]) =>
      apiRequest(`/projects/${projectKey}/columns/reorder`, { method: "POST", body: JSON.stringify({ orderedIds }) }),
    onSuccess: refreshProject,
  });

  const saveDocumentationUrl = useMutation({
    mutationFn: () =>
      apiRequest<{ documentationUrl?: string | null }>(`/projects/${projectKey}`, {
        method: "PUT",
        body: JSON.stringify({
          name: project?.name,
          description: project?.description ?? null,
          leadUserId: project?.lead?.id ?? null,
          autoMergeAndDeploy: project?.autoMergeAndDeploy ?? true,
          defaultReleaseEnvironment: project?.defaultReleaseEnvironment ?? "",
          documentationUrl: documentationUrl.trim(),
        }),
      }),
    onSuccess: (saved) => {
      setDocumentationUrl(saved?.documentationUrl ?? documentationUrl.trim());
      setDocumentationNotice("项目文档链接已保存");
      refreshProject();
      queryClient.invalidateQueries({ queryKey: ["projects"] });
    },
  });
  const documentationDirty = documentationUrl.trim() !== (project?.documentationUrl ?? "");

  const columns = [...(project?.columns ?? [])].sort((a, b) => a.sortOrder - b.sortOrder);
  const savedEnvironment = project?.defaultReleaseEnvironment ?? "";
  const environmentDirty = releaseEnvironment.trim() !== savedEnvironment;

  const moveColumn = (index: number, direction: -1 | 1) => {
    const target = index + direction;
    if (target < 0 || target >= columns.length) return;
    const orderedIds = columns.map((column) => column.id);
    [orderedIds[index], orderedIds[target]] = [orderedIds[target], orderedIds[index]];
    reorderColumns.mutate(orderedIds);
  };

  return (
    <>
      {!isAdmin ? <p className="notice">只有项目管理员可以修改设置，当前为只读视图。</p> : null}

      <section className="panel" aria-label="基本信息">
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
                value={isAdmin ? keyDraft : (project?.key ?? "")}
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
              <select
                value={leadId}
                disabled={!isAdmin}
                onChange={(event) => setLeadId(event.target.value === "" ? "" : Number(event.target.value))}
              >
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
              <div className="rich-editor">
                <p className="muted rich-hint">正在加载项目描述…</p>
              </div>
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
      <section className="panel" aria-label="自动执行">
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
          <p className="muted tiny">
            关闭时，agent 只把代码留在分支上，不自动合并与部署。修改后立即保存，无需点击按钮。
          </p>
          {saveAutoExecute.isPending ? <p className="muted tiny">保存中…</p> : null}
          {saveAutoExecute.isError ? <p className="form-error">{(saveAutoExecute.error as Error).message}</p> : null}
          {autoNotice ? <p className="form-success">{autoNotice}</p> : null}
        </div>
      </section>

      <section className="panel" id="project-documentation" aria-label="项目文档链接">
        <header className="panel-header">
          <h2>项目文档</h2>
        </header>
        <div className="form-stack">
          <label className="field">
            <span>文档链接</span>
            <input
              type="url"
              value={documentationUrl}
              readOnly={!isAdmin}
              maxLength={2000}
              placeholder="https://docs.example.com/project"
              onChange={(event) => setDocumentationUrl(event.target.value)}
            />
            <span className="muted tiny">显示在本项目所有工单的描述上方，Agent 输出的设计文档可统一链接到这里。</span>
          </label>
          {saveDocumentationUrl.isError ? (
            <p className="form-error">{(saveDocumentationUrl.error as Error).message}</p>
          ) : null}
          {documentationNotice ? <p className="form-success">{documentationNotice}</p> : null}
          {isAdmin ? (
            <div className="form-actions">
              <button
                type="button"
                className="button primary"
                disabled={saveDocumentationUrl.isPending || !documentationDirty}
                onClick={() => saveDocumentationUrl.mutate()}
              >
                {saveDocumentationUrl.isPending ? "保存中…" : "保存文档链接"}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      {/* AP-264: 项目级默认 release 环境，供 release 工单与发布流程默认使用。 */}
      <section className="panel" id="project-release-environment" aria-label="默认 release 环境">
        <header className="panel-header">
          <h2>默认 release 环境</h2>
        </header>
        <div className="form-stack">
          <label className="field">
            <span>默认 release 环境</span>
            <input
              list="release-environment-options"
              value={releaseEnvironment}
              readOnly={!isAdmin}
              maxLength={64}
              placeholder="例如：生产环境 / 测试环境（留空表示未设置）"
              onChange={(event) => {
                setReleaseEnvironment(event.target.value);
                setEnvironmentNotice("");
              }}
            />
            <datalist id="release-environment-options">
              {RELEASE_ENVIRONMENT_SUGGESTIONS.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
            <span className="muted tiny">
              本项目创建 release 工单、执行发布时默认使用的环境名称；可从候选项选择或直接填写（最多 64
              字），留空表示未设置。
            </span>
          </label>
          {saveReleaseEnvironment.isError ? (
            <p className="form-error">{(saveReleaseEnvironment.error as Error).message}</p>
          ) : null}
          {environmentNotice ? <p className="form-success">{environmentNotice}</p> : null}
          {isAdmin ? (
            <div className="form-actions">
              <button
                type="button"
                className="button primary"
                disabled={saveReleaseEnvironment.isPending || !environmentDirty}
                onClick={() => saveReleaseEnvironment.mutate()}
              >
                {saveReleaseEnvironment.isPending ? "保存中…" : "保存"}
              </button>
            </div>
          ) : null}
        </div>
      </section>

      <section className="panel" aria-label="工作流列">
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
                if (
                  await confirm({
                    message: `删除列「${column.name}」？该列的问题会移动到第一列。`,
                    danger: true,
                    confirmLabel: "删除列",
                  })
                ) {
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
            <input
              value={newColumn}
              placeholder="新列名称，例如 QA 验证"
              onChange={(event) => setNewColumn(event.target.value)}
            />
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
    </>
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
          wipLimit: wip === "" ? null : Number(wip),
        }),
      }),
    onSuccess: onSaved,
  });

  const dirty =
    name !== column.name ||
    category !== column.category ||
    wip !== (column.wipLimit == null ? "" : String(column.wipLimit));

  return (
    <div className="column-row">
      <div className="column-row-order">
        <button
          type="button"
          className="icon-button"
          disabled={!canEdit || isFirst}
          title="上移"
          onClick={() => onMove(-1)}
        >
          ↑
        </button>
        <button
          type="button"
          className="icon-button"
          disabled={!canEdit || isLast}
          title="下移"
          onClick={() => onMove(1)}
        >
          ↓
        </button>
      </div>
      <input value={name} readOnly={!canEdit} onChange={(event) => setName(event.target.value)} />
      <select
        value={category}
        disabled={!canEdit}
        onChange={(event) => setCategory(event.target.value as ColumnCategory)}
      >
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
          <button
            type="button"
            className="button small"
            disabled={!dirty || save.isPending}
            onClick={() => save.mutate()}
          >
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
