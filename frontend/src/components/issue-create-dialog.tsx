import { useMutation } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { apiRequest } from "../api";
import { useProject, useRefreshProject, useSprints } from "../hooks/use-project-data";
import { ISSUE_TYPE_LABEL, ISSUE_TYPES, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { copyTitle } from "../lib/issue-title";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { ColumnDto, IssueDetail, IssuePriority, IssueType, MemberDto, SprintDto } from "../lib/types";
import Modal from "./modal";
import { RichTextEditor, type RichTextEditorApi } from "./rich-text-editor-loader";

interface Props {
  projectKey: string;
  columns: ColumnDto[];
  sprints: SprintDto[];
  members: MemberDto[];
  defaultColumnId?: number;
  defaultSprintId?: number | null;
  /** AP-65: 复制问题时预填标题与描述，其余字段保持创建默认值。 */
  initialTitle?: string;
  initialDescription?: string;
  /** AP-65: 允许复制时选择目标项目；列/成员/迭代按所选项目实时加载。 */
  selectableProjects?: Array<{ key: string; name: string }>;
  onClose: () => void;
  onCreated?: (issue: IssueDetail) => void;
}

function draftColumnId(columns: ColumnDto[]): number | "" {
  const draft = columns.find((column) => column.category === "Draft" || column.name === "Draft");
  return draft?.id ?? columns[0]?.id ?? "";
}

export default function IssueCreateDialog({
  projectKey,
  columns,
  sprints,
  members,
  defaultColumnId,
  defaultSprintId,
  initialTitle,
  initialDescription,
  selectableProjects,
  onClose,
  onCreated,
}: Props) {
  const isCopyMode = initialTitle !== undefined || initialDescription !== undefined;
  const statusConfig = useStatusConfig();
  const canSelectProject = Boolean(selectableProjects?.length);
  const [selectedKey, setSelectedKey] = useState(projectKey);
  const effectiveKey = canSelectProject ? selectedKey : projectKey;
  const { data: selectedProject, isLoading: selectedProjectLoading } = useProject(effectiveKey);
  const { data: selectedSprints } = useSprints(canSelectProject ? effectiveKey : "");
  const refreshProject = useRefreshProject(effectiveKey);
  const effectiveColumns = canSelectProject ? (selectedProject?.columns ?? []) : columns;
  const effectiveSprints = canSelectProject ? (selectedSprints ?? []) : sprints;
  const effectiveMembers = canSelectProject ? (selectedProject?.members ?? []) : members;
  // AP-145: 复制模式下标题默认追加「 - Copy」后缀，新建模式保持为空。
  const [title, setTitle] = useState(() => (isCopyMode ? copyTitle(initialTitle ?? "") : ""));
  const [description, setDescription] = useState(initialDescription ?? "");
  const [type, setType] = useState<IssueType>("Task");
  const [priority, setPriority] = useState<IssuePriority>("Medium");
  const [columnId, setColumnId] = useState<number | "">(defaultColumnId ?? "");
  const resolvedColumnId =
    columnId === ""
      ? isCopyMode || canSelectProject
        ? draftColumnId(effectiveColumns)
        : (effectiveColumns[0]?.id ?? "")
      : columnId;
  const [sprintId, setSprintId] = useState<number | "">(defaultSprintId ?? "");
  const [assigneeId, setAssigneeId] = useState<number | "">("");
  const [storyPoints, setStoryPoints] = useState("");
  // AP-177: 「自动执行」默认值取项目配置（项目设置里的「自动 merge 代码并部署」），不再固定勾选。
  const projectAutoExecute = selectedProject?.autoMergeAndDeploy ?? true;
  const [autoExecute, setAutoExecute] = useState(projectAutoExecute);
  useEffect(() => {
    setAutoExecute(projectAutoExecute);
  }, [projectAutoExecute, effectiveKey]);
  const editorApiRef = useRef<RichTextEditorApi | null>(null);

  const createIssue = useMutation({
    mutationFn: async () => {
      // JIRA-50: 描述里粘贴的图片先以 blob 预览，创建问题成功后再上传为附件并替换链接。
      const cleanDescription = editorApiRef.current?.getCleanHtml() ?? description;
      const created = await apiRequest<IssueDetail>(`/projects/${effectiveKey}/issues`, {
        method: "POST",
        body: JSON.stringify({
          title,
          description: cleanDescription || null,
          type,
          priority,
          columnId: resolvedColumnId === "" ? null : Number(resolvedColumnId),
          sprintId: sprintId === "" ? null : Number(sprintId),
          assigneeId: assigneeId === "" ? null : Number(assigneeId),
          storyPoints: storyPoints === "" ? null : Number(storyPoints),
          dueDate: null,
          autoExecute,
        }),
      });
      if (editorApiRef.current?.hasPendingImages()) {
        const finalDescription = await editorApiRef.current.flushPendingImages(created.id);
        if (finalDescription && finalDescription !== cleanDescription) {
          return await apiRequest<IssueDetail>(`/issues/${created.id}`, {
            method: "PUT",
            body: JSON.stringify({ description: finalDescription }),
          });
        }
      }
      return created;
    },
    onSuccess: (issue) => {
      refreshProject();
      onCreated?.(issue);
      onClose();
    },
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    createIssue.mutate();
  };

  return (
    <Modal
      title={isCopyMode ? "复制问题" : "新建问题"}
      subtitle={`项目 ${effectiveKey}`}
      onClose={onClose}
      wide
      extraWide
      footer={
        <>
          <button type="button" className="button ghost" onClick={onClose}>
            取消
          </button>
          <button
            type="submit"
            form="create-issue-form"
            className="button primary"
            disabled={createIssue.isPending || !title.trim() || (canSelectProject && selectedProjectLoading)}
          >
            {createIssue.isPending ? "创建中…" : "创建问题"}
          </button>
        </>
      }
    >
      <form id="create-issue-form" className="form-stack" onSubmit={submit}>
        {canSelectProject ? (
          <label className="field">
            <span>项目</span>
            <select
              aria-label="选择复制目标项目"
              value={selectedKey}
              onChange={(event) => {
                setSelectedKey(event.target.value);
                setColumnId("");
                setSprintId("");
                setAssigneeId("");
              }}
            >
              {selectableProjects!.map((item) => (
                <option key={item.key} value={item.key}>
                  {item.key} · {item.name}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label className="field">
          <span>标题</span>
          <input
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
            onReady={(api) => {
              editorApiRef.current = api;
            }}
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
            <select
              value={resolvedColumnId}
              onChange={(event) => setColumnId(event.target.value === "" ? "" : Number(event.target.value))}
            >
              {effectiveColumns.map((column) => (
                <option key={column.id} value={column.id}>
                  {resolveDisplayStatusLabel(statusConfig, column.category, column.name)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>迭代</span>
            <select
              value={sprintId}
              onChange={(event) => setSprintId(event.target.value === "" ? "" : Number(event.target.value))}
            >
              <option value="">Backlog</option>
              {effectiveSprints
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
            <select
              value={assigneeId}
              onChange={(event) => setAssigneeId(event.target.value === "" ? "" : Number(event.target.value))}
            >
              <option value="">未分配</option>
              {effectiveMembers.map((member) => (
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
              <input type="checkbox" checked={autoExecute} onChange={(event) => setAutoExecute(event.target.checked)} />
              <span>自动 merge 代码并部署</span>
            </span>
          </label>
        </div>

        {createIssue.isError ? <p className="form-error">{(createIssue.error as Error).message}</p> : null}
      </form>
    </Modal>
  );
}
