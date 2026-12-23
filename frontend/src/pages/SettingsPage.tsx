import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { apiDownload, apiRequest, apiUpload, saveBlob } from "../api";
import { useAuth } from "../app-context";
import { useProject, useRefreshProject } from "../hooks/use-project-data";
import { CATEGORY_LABEL } from "../lib/enums";
import { useConfirm } from "../components/confirm-provider";
import type { AttachmentDto, ColumnCategory, ColumnDto } from "../lib/types";

const CATEGORIES: ColumnCategory[] = ["Draft", "Todo", "InProgress", "Done", "Closed"];

export default function SettingsPage() {
  const { projectKey = "" } = useParams();
  const { data: project } = useProject(projectKey);
  const refreshProject = useRefreshProject(projectKey);
  const confirm = useConfirm();
  const queryClient = useQueryClient();
  const { user } = useAuth();
  const isAdmin = project?.myRole === "Admin";

  const [projectFiles, setProjectFiles] = useState<File[]>([]);
  const attachmentsQuery = useQuery({
    queryKey: ["project-attachments", projectKey],
    queryFn: () => apiRequest<AttachmentDto[]>(`/projects/${projectKey}/attachments`),
    enabled: Boolean(projectKey)
  });
  const uploadAttachments = useMutation({
    mutationFn: async () => {
      for (const file of projectFiles) {
        const formData = new FormData();
        formData.append("file", file);
        await apiUpload(`/projects/${projectKey}/attachments`, formData);
      }
    },
    onSuccess: () => {
      setProjectFiles([]);
      queryClient.invalidateQueries({ queryKey: ["project-attachments", projectKey] });
    }
  });
  const removeAttachment = useMutation({
    mutationFn: (attachmentId: number) => apiRequest(`/project-attachments/${attachmentId}`, { method: "DELETE" }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ["project-attachments", projectKey] })
  });

  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [leadId, setLeadId] = useState<number | "">("");
  const [notice, setNotice] = useState("");

  const [newColumn, setNewColumn] = useState("");
  const [newCategory, setNewCategory] = useState<ColumnCategory>("Todo");
  const [newWip, setNewWip] = useState("");

  useEffect(() => {
    if (!project) return;
    setName(project.name);
    setDescription(project.description ?? "");
    setLeadId(project.lead?.id ?? "");
  }, [project?.id, project?.name, project?.description, project?.lead?.id]);

  const saveProject = useMutation({
    mutationFn: () =>
      apiRequest(`/projects/${projectKey}`, {
        method: "PUT",
        body: JSON.stringify({
          name,
          description: description || null,
          leadUserId: leadId === "" ? null : Number(leadId)
        })
      }),
    onSuccess: () => {
      setNotice("项目信息已保存");
      refreshProject();
    }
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
            if (name.trim()) saveProject.mutate();
          }}
        >
          <div className="form-grid">
            <label className="field">
              <span>项目标识</span>
              <input value={project?.key ?? ""} readOnly />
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
          <label className="field">
            <span>项目描述</span>
            <textarea rows={3} value={description} readOnly={!isAdmin} onChange={(event) => setDescription(event.target.value)} />
          </label>
          {saveProject.isError ? <p className="form-error">{(saveProject.error as Error).message}</p> : null}
          {notice ? <p className="form-success">{notice}</p> : null}
          {isAdmin ? (
            <div className="form-actions">
              <button type="submit" className="button primary" disabled={saveProject.isPending}>
                {saveProject.isPending ? "保存中…" : "保存基本信息"}
              </button>
            </div>
          ) : null}
        </form>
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
              {CATEGORIES.map((category) => (
                <option key={category} value={category}>
                  {CATEGORY_LABEL[category]}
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

      <section className="panel">
        <header className="panel-header">
          <h2>项目附件</h2>
          <span className="muted tiny">新建项目时可一并上传，也可在这里补传或下载</span>
        </header>

        {(attachmentsQuery.data ?? []).length > 0 ? (
          <ul className="project-file-list project-attachment-list">
            {(attachmentsQuery.data ?? []).map((item) => (
              <li key={item.id}>
                <span className="project-attachment-name" title={item.fileName}>{item.fileName}</span>
                <span className="muted tiny">{item.uploader.displayName} · {Math.max(1, Math.round(item.sizeBytes / 1024))} KB</span>
                <button
                  type="button"
                  className="button ghost small"
                  onClick={async () => {
                    const { blob, fileName } = await apiDownload(`/project-attachments/${item.id}/download`);
                    saveBlob(blob, fileName);
                  }}
                >
                  下载
                </button>
                {isAdmin || item.uploader.id === user?.id ? (
                  <button
                    type="button"
                    className="button ghost small danger"
                    onClick={async () => {
                      if (await confirm({ message: `删除附件「${item.fileName}」？`, danger: true, confirmLabel: "删除附件" })) {
                        removeAttachment.mutate(item.id);
                      }
                    }}
                  >
                    删除
                  </button>
                ) : null}
              </li>
            ))}
          </ul>
        ) : (
          <p className="muted">暂无项目附件</p>
        )}

        <input
          type="file"
          multiple
          aria-label="选择项目附件"
          onChange={(event) => {
            const picked = Array.from(event.target.files ?? []);
            setProjectFiles((current) => [...current, ...picked]);
            event.target.value = "";
          }}
        />
        {projectFiles.length > 0 ? (
          <ul className="project-file-list">
            {projectFiles.map((file, index) => (
              <li key={`${file.name}:${file.size}:${index}`}>
                <span>{file.name}</span>
                <button
                  type="button"
                  className="link-button"
                  aria-label={`移除 ${file.name}`}
                  onClick={() => setProjectFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))}
                >
                  移除
                </button>
              </li>
            ))}
          </ul>
        ) : null}
        {isAdmin ? (
          <div className="form-actions">
            <button
              type="button"
              className="button primary"
              disabled={projectFiles.length === 0 || uploadAttachments.isPending}
              onClick={() => uploadAttachments.mutate()}
            >
              {uploadAttachments.isPending ? "上传中…" : "上传附件"}
            </button>
          </div>
        ) : null}
        {uploadAttachments.isError ? <p className="form-error">{(uploadAttachments.error as Error).message}</p> : null}
        {removeAttachment.isError ? <p className="form-error">{(removeAttachment.error as Error).message}</p> : null}
      </section>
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
        {CATEGORIES.map((item) => (
          <option key={item} value={item}>
            {CATEGORY_LABEL[item]}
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
