import { useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useRefreshProject } from "../hooks/use-project-data";
import { ISSUE_TYPES, ISSUE_TYPE_LABEL, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import type { ColumnDto, IssueDetail, IssuePriority, IssueType, MemberDto, SprintDto } from "../lib/types";
import Modal from "./modal";
import { RichTextEditor, type RichTextEditorApi } from "./rich-text-editor";

interface Props {
  projectKey: string;
  columns: ColumnDto[];
  sprints: SprintDto[];
  members: MemberDto[];
  defaultColumnId?: number;
  defaultSprintId?: number | null;
  onClose: () => void;
  onCreated?: (issue: IssueDetail) => void;
}

export default function IssueCreateDialog({
  projectKey,
  columns,
  sprints,
  members,
  defaultColumnId,
  defaultSprintId,
  onClose,
  onCreated
}: Props) {
  const refreshProject = useRefreshProject(projectKey);
  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [type, setType] = useState<IssueType>("Task");
  const [priority, setPriority] = useState<IssuePriority>("Medium");
  const [columnId, setColumnId] = useState<number | "">(defaultColumnId ?? columns[0]?.id ?? "");
  const [sprintId, setSprintId] = useState<number | "">(defaultSprintId ?? "");
  const [assigneeId, setAssigneeId] = useState<number | "">("");
  const [storyPoints, setStoryPoints] = useState("");
  const [autoExecute, setAutoExecute] = useState(true);
  const editorApiRef = useRef<RichTextEditorApi | null>(null);

  const createIssue = useMutation({
    mutationFn: async () => {
      // JIRA-50: 描述里粘贴的图片先以 blob 预览，创建问题成功后再上传为附件并替换链接。
      const cleanDescription = editorApiRef.current?.getCleanHtml() ?? description;
      const created = await apiRequest<IssueDetail>(`/projects/${projectKey}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title,
          description: cleanDescription || null,
          type,
          priority,
          columnId: columnId === "" ? null : Number(columnId),
          sprintId: sprintId === "" ? null : Number(sprintId),
          assigneeId: assigneeId === "" ? null : Number(assigneeId),
          storyPoints: storyPoints === "" ? null : Number(storyPoints),
          dueDate: null,
          autoExecute
        })
      });
      if (editorApiRef.current?.hasPendingImages()) {
        const finalDescription = await editorApiRef.current.flushPendingImages(created.id);
        if (finalDescription && finalDescription !== cleanDescription) {
          return await apiRequest<IssueDetail>(`/issues/${created.id}`, {
            method: "PUT",
            body: JSON.stringify({ description: finalDescription })
          });
        }
      }
      return created;
    },
    onSuccess: (issue) => {
      refreshProject();
      onCreated?.(issue);
      onClose();
    }
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    createIssue.mutate();
  };

  return (
    <Modal
      title="新建问题"
      subtitle={`项目 ${projectKey}`}
      onClose={onClose}
      wide
      footer={
        <>
          <button type="button" className="button ghost" onClick={onClose}>
            取消
          </button>
          <button type="submit" form="create-issue-form" className="button primary" disabled={createIssue.isPending || !title.trim()}>
            {createIssue.isPending ? "创建中…" : "创建问题"}
          </button>
        </>
      }
    >
      <form id="create-issue-form" className="form-stack" onSubmit={submit}>
        <label className="field">
          <span>标题</span>
          <input
            autoFocus
            value={title}
            maxLength={255}
            placeholder="例如：看板卡片支持右键快捷操作"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <div className="field">
          <span>描述</span>
          <RichTextEditor
            value={description}
            issueId={null}
            onChange={setDescription}
            onReady={(api) => { editorApiRef.current = api; }}
            placeholder="补充背景、验收标准或复现步骤（可选）"
            ariaLabel="问题描述编辑器"
          />
        </div>

        <div className="form-grid">
          <label className="field">
            <span>类型</span>
            <select value={type} onChange={(event) => setType(event.target.value as IssueType)}>
              {ISSUE_TYPES.map((item) => (
                <option key={item} value={item}>
                  {ISSUE_TYPE_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>优先级</span>
            <select value={priority} onChange={(event) => setPriority(event.target.value as IssuePriority)}>
              {PRIORITIES.map((item) => (
                <option key={item} value={item}>
                  {PRIORITY_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>状态</span>
            <select value={columnId} onChange={(event) => setColumnId(event.target.value === "" ? "" : Number(event.target.value))}>
              {columns.map((column) => (
                <option key={column.id} value={column.id}>
                  {column.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>迭代</span>
            <select value={sprintId} onChange={(event) => setSprintId(event.target.value === "" ? "" : Number(event.target.value))}>
              <option value="">Backlog</option>
              {sprints
                .filter((sprint) => sprint.state !== "Completed")
                .map((sprint) => (
                  <option key={sprint.id} value={sprint.id}>
                    {sprint.name}
                  </option>
                ))}
            </select>
          </label>
          <label className="field">
            <span>负责人</span>
            <select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value === "" ? "" : Number(event.target.value))}>
              <option value="">未分配</option>
              {members.map((member) => (
                <option key={member.user.id} value={member.user.id}>
                  {member.user.displayName}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>故事点</span>
            <input
              type="number"
              min={0}
              max={100}
              value={storyPoints}
              placeholder="可选"
              onChange={(event) => setStoryPoints(event.target.value)}
            />
          </label>
          <label className="field field-checkbox">
            <span>自动执行</span>
            <span className="checkbox-line">
              <input
                type="checkbox"
                checked={autoExecute}
                onChange={(event) => setAutoExecute(event.target.checked)}
              />
              <span>自动 merge 代码并部署</span>
            </span>
          </label>
        </div>

        {createIssue.isError ? <p className="form-error">{(createIssue.error as Error).message}</p> : null}
      </form>
    </Modal>
  );
}
