import { useEffect, useRef, useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { apiRequest } from "../api";
import { useProject, useRefreshProject, useSprints } from "../hooks/use-project-data";
import { ISSUE_TYPES, ISSUE_TYPE_LABEL, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { copyTitle } from "../lib/issue-title";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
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

/** AP-246：新建问题草稿的本地存储键，按项目隔离；复制模式不读写草稿。 */
const DRAFT_KEY_PREFIX = "jl_issue_create_draft:";

interface IssueDraft {
  title: string;
  description: string;
  type: IssueType;
  priority: IssuePriority;
  columnId: number | "";
  sprintId: number | "";
  assigneeId: number | "";
  storyPoints: string;
  autoExecute: boolean;
  savedAt: string;
}

export function issueDraftKey(projectKey: string): string {
  return DRAFT_KEY_PREFIX + projectKey;
}

/** 读取草稿并校验字段，损坏或旧版本数据直接忽略。 */
export function readIssueDraft(projectKey: string): IssueDraft | null {
  try {
    const raw = window.localStorage.getItem(issueDraftKey(projectKey));
    if (!raw) return null;
    const value = JSON.parse(raw) as Partial<IssueDraft> | null;
    if (!value || typeof value !== "object" || typeof value.title !== "string" || typeof value.description !== "string") return null;
    return {
      title: value.title,
      description: value.description,
      type: ISSUE_TYPES.includes(value.type as IssueType) ? (value.type as IssueType) : "Task",
      priority: PRIORITIES.includes(value.priority as IssuePriority) ? (value.priority as IssuePriority) : "Medium",
      columnId: typeof value.columnId === "number" ? value.columnId : "",
      sprintId: typeof value.sprintId === "number" ? value.sprintId : "",
      assigneeId: typeof value.assigneeId === "number" ? value.assigneeId : "",
      storyPoints: typeof value.storyPoints === "string" ? value.storyPoints : "",
      autoExecute: typeof value.autoExecute === "boolean" ? value.autoExecute : true,
      savedAt: typeof value.savedAt === "string" ? value.savedAt : ""
    };
  } catch {
    return null;
  }
}

function formatDraftClock(iso: string): string {
  const date = iso ? new Date(iso) : null;
  if (!date || Number.isNaN(date.getTime())) return "";
  const pad = (part: number) => String(part).padStart(2, "0");
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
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
  onCreated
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
  const draftKey = issueDraftKey(projectKey);
  /** AP-246：新建模式进入时读取上次自动保存的草稿；复制模式不恢复草稿。 */
  const [restoredDraft, setRestoredDraft] = useState<IssueDraft | null>(() =>
    isCopyMode ? null : readIssueDraft(projectKey)
  );
  // AP-145: 复制模式下标题默认追加「 - Copy」后缀，新建模式保持为空。
  const [title, setTitle] = useState(() => (isCopyMode ? copyTitle(initialTitle ?? "") : (restoredDraft?.title ?? "")));
  const [description, setDescription] = useState(() =>
    isCopyMode ? (initialDescription ?? "") : (restoredDraft?.description ?? "")
  );
  const [type, setType] = useState<IssueType>(() => restoredDraft?.type ?? "Task");
  const [priority, setPriority] = useState<IssuePriority>(() => restoredDraft?.priority ?? "Medium");
  const [columnId, setColumnId] = useState<number | "">(() => restoredDraft?.columnId ?? defaultColumnId ?? "");
  const resolvedColumnId = columnId === "" ? (isCopyMode || canSelectProject ? draftColumnId(effectiveColumns) : (effectiveColumns[0]?.id ?? "")) : columnId;
  const [sprintId, setSprintId] = useState<number | "">(() => restoredDraft?.sprintId ?? defaultSprintId ?? "");
  const [assigneeId, setAssigneeId] = useState<number | "">(() => restoredDraft?.assigneeId ?? "");
  const [storyPoints, setStoryPoints] = useState(() => restoredDraft?.storyPoints ?? "");
  // AP-177: 「自动执行」默认值取项目配置（项目设置里的「自动 merge 代码并部署」），不再固定勾选。
  const projectAutoExecute = selectedProject?.autoMergeAndDeploy ?? true;
  const [autoExecute, setAutoExecute] = useState(() => restoredDraft?.autoExecute ?? projectAutoExecute);
  const autoExecuteTouched = useRef(Boolean(restoredDraft));
  useEffect(() => {
    // AP-246：用户手动改过或从草稿恢复时，项目配置返回后不再覆盖已保存的选择。
    if (!autoExecuteTouched.current) setAutoExecute(projectAutoExecute);
  }, [projectAutoExecute, effectiveKey]);
  const editorApiRef = useRef<RichTextEditorApi | null>(null);
  const [savedAt, setSavedAt] = useState(() => restoredDraft?.savedAt ?? "");
  const skipFirstDraftSave = useRef(true);

  // AP-246：有内容就自动写入本地草稿（标题/描述清空后移除草稿），创建成功后清除。
  useEffect(() => {
    if (isCopyMode) return;
    if (skipFirstDraftSave.current) {
      skipFirstDraftSave.current = false;
      return;
    }
    const hasContent = title.trim().length > 0 || description.trim().length > 0;
    if (!hasContent) {
      try {
        window.localStorage.removeItem(draftKey);
      } catch {
        /* 存储不可用时不影响创建流程 */
      }
      setSavedAt("");
      return;
    }
    const draft: IssueDraft = {
      title,
      description,
      type,
      priority,
      columnId,
      sprintId,
      assigneeId,
      storyPoints,
      autoExecute,
      savedAt: new Date().toISOString()
    };
    try {
      window.localStorage.setItem(draftKey, JSON.stringify(draft));
      setSavedAt(draft.savedAt);
    } catch {
      /* 存储不可用时忽略自动保存 */
    }
  }, [isCopyMode, draftKey, title, description, type, priority, columnId, sprintId, assigneeId, storyPoints, autoExecute]);

  const discardDraft = () => {
    try {
      window.localStorage.removeItem(draftKey);
    } catch {
      /* 忽略存储不可用 */
    }
    skipFirstDraftSave.current = true;
    setRestoredDraft(null);
    setSavedAt("");
    setTitle("");
    setDescription("");
    setType("Task");
    setPriority("Medium");
    setColumnId(defaultColumnId ?? "");
    setSprintId(defaultSprintId ?? "");
    setAssigneeId("");
    setStoryPoints("");
    autoExecuteTouched.current = false;
    setAutoExecute(projectAutoExecute);
  };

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
      // AP-246：创建成功后清除自动保存的草稿，避免下次新建时恢复旧内容。
      try {
        window.localStorage.removeItem(draftKey);
      } catch {
        /* 忽略存储不可用 */
      }
      setSavedAt("");
      setRestoredDraft(null);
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
                <option key={item.key} value={item.key}>{item.key} · {item.name}</option>
              ))}
            </select>
          </label>
        ) : null}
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
            <select value={resolvedColumnId} onChange={(event) => setColumnId(event.target.value === "" ? "" : Number(event.target.value))}>
              {effectiveColumns.map((column) => (
                <option key={column.id} value={column.id}>
                  {resolveDisplayStatusLabel(statusConfig, column.category, column.name)}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>迭代</span>
            <select value={sprintId} onChange={(event) => setSprintId(event.target.value === "" ? "" : Number(event.target.value))}>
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
            <select value={assigneeId} onChange={(event) => setAssigneeId(event.target.value === "" ? "" : Number(event.target.value))}>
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
              <input
                type="checkbox"
                checked={autoExecute}
                onChange={(event) => {
                  autoExecuteTouched.current = true;
                  setAutoExecute(event.target.checked);
                }}
              />
              <span>自动 merge 代码并部署</span>
            </span>
          </label>
        </div>

        {!isCopyMode && (restoredDraft || savedAt) ? (
          <div className="issue-draft-bar" role="status" aria-label="草稿状态">
            {restoredDraft ? (
              <>
                <span className="issue-draft-restored">
                  已恢复上次自动保存的草稿{restoredDraft.savedAt ? `（${formatDraftClock(restoredDraft.savedAt)}）` : ""}
                </span>
                <button type="button" className="button ghost small" onClick={discardDraft}>
                  丢弃草稿
                </button>
              </>
            ) : null}
            {savedAt ? <span className="muted">草稿已自动保存 {formatDraftClock(savedAt)}</span> : null}
          </div>
        ) : null}

        {createIssue.isError ? <p className="form-error">{(createIssue.error as Error).message}</p> : null}
      </form>
    </Modal>
  );
}
