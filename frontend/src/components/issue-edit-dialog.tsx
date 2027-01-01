import { useMutation } from "@tanstack/react-query";
import { useState } from "react";
import { apiRequest } from "../api";
import { useProject, useSprints } from "../hooks/use-project-data";
import { ISSUE_TYPE_LABEL, ISSUE_TYPES, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { formatDateInput } from "../lib/format";
import { stripTitlePrefix } from "../lib/issue-title";
import { resolveDisplayStatusLabel, useStatusConfig } from "../lib/status-config";
import type { IssueDetail, IssuePriority, IssueType } from "../lib/types";
import Modal from "./modal";
import { RichTextEditor } from "./rich-text-editor-loader";

interface Props {
  issue: IssueDetail;
  /** AP-212：仅编辑弹窗内可改项目；下拉只列出当前用户可写（非 Viewer）的项目。 */
  selectableProjects: Array<{ key: string; name: string }>;
  onClose: () => void;
  onSaved: (saved: IssueDetail) => void;
}

/**
 * AP-212：详情页「编辑」按钮弹出的整单编辑弹窗。
 * 预填当前工单的全部可编辑字段（标题 / 描述 / 类型 / 优先级 / 状态 / 迭代 / 负责人 / 故事点 / 截止日期 / 自动执行），
 * 并提供项目下拉——迁移到其他项目时列 / 迭代 / 负责人按目标项目重新归一化（后端同样校验兜底）。
 */
export default function IssueEditDialog({ issue, selectableProjects, onClose, onSaved }: Props) {
  const statusConfig = useStatusConfig();
  const originalKey = issue.projectKey;
  const [selectedKey, setSelectedKey] = useState(originalKey);
  const projectChanged = selectedKey !== originalKey;
  const { data: selectedProject, isLoading: selectedProjectLoading } = useProject(selectedKey);
  const { data: selectedSprints } = useSprints(selectedKey);
  const columns = selectedProject?.columns ?? [];
  const members = selectedProject?.members ?? [];
  const sprints = selectedSprints ?? [];

  // 标题输入框不含 KEY-NUMBER 前缀，与详情页内联编辑保持一致。
  const [title, setTitle] = useState(() => stripTitlePrefix(issue.title, issue.key));
  const [description, setDescription] = useState(issue.description ?? "");
  const [type, setType] = useState<IssueType>(issue.type);
  const [priority, setPriority] = useState<IssuePriority>(issue.priority);
  const [columnId, setColumnId] = useState<number | "">(issue.column.id);
  const [sprintId, setSprintId] = useState<number | "">(issue.sprintId ?? "");
  const [assigneeId, setAssigneeId] = useState<number | "">(issue.assignee?.id ?? "");
  const [storyPoints, setStoryPoints] = useState(issue.storyPoints == null ? "" : String(issue.storyPoints));
  const [dueDate, setDueDate] = useState(formatDateInput(issue.dueDate));
  const [autoExecute, setAutoExecute] = useState(issue.autoExecute);

  // AP-212：未改项目时完整保留预填值；只有用户主动切换项目才清空列 / 迭代 / 负责人，
  // 由用户按目标项目重新选择（后端也会把不属于目标项目的值归一化清空，双保险）。
  const resolvedColumnId: number | "" = columnId === "" ? (columns.length > 0 ? columns[0].id : "") : columnId;
  const sprintOptions = sprints.filter((sprint) => sprint.state !== "Completed" || sprint.id === issue.sprintId);

  const saveIssue = useMutation({
    mutationFn: () =>
      apiRequest<IssueDetail>(`/issues/${issue.id}`, {
        method: "PUT",
        body: JSON.stringify({
          title,
          description: description || null,
          type,
          priority,
          columnId: resolvedColumnId === "" ? null : Number(resolvedColumnId),
          sprintId: sprintId === "" ? null : Number(sprintId),
          assigneeId: assigneeId === "" ? null : Number(assigneeId),
          storyPoints: storyPoints === "" ? null : Number(storyPoints),
          dueDate: dueDate || null,
          autoExecute,
          targetProjectKey: projectChanged ? selectedKey : null,
        }),
      }),
    onSuccess: (saved) => onSaved(saved),
  });

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!title.trim()) return;
    saveIssue.mutate();
  };

  return (
    <Modal
      title="编辑问题"
      subtitle={`工单 ${issue.key}${projectChanged ? ` → 迁移到 ${selectedKey}` : ""}`}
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
            form="edit-issue-form"
            className="button primary"
            disabled={saveIssue.isPending || !title.trim() || (projectChanged && selectedProjectLoading)}
          >
            {saveIssue.isPending ? "保存中…" : "保存修改"}
          </button>
        </>
      }
    >
      {/* AP-385: Jira 风格行式布局——label 右对齐在左、控件在右，必填字段带红色 *。 */}
      <form id="edit-issue-form" className="jira-form" onSubmit={submit}>
        <label className="field jira-row">
          <span className="jira-label required">项目</span>
          <select
            aria-label="修改所属项目"
            value={selectedKey}
            onChange={(event) => {
              setSelectedKey(event.target.value);
              // 切换项目后原列 / 迭代 / 负责人不再适用，清空重选；未改项目时预填值保持不动。
              setColumnId("");
              setSprintId("");
              setAssigneeId("");
            }}
          >
            {selectableProjects.map((item) => (
              <option key={item.key} value={item.key}>
                {item.key} · {item.name}
              </option>
            ))}
          </select>
          {projectChanged ? (
            <span className="muted jira-hint">
              迁移后状态将重置为目标项目的{columns[0] ? `「${columns[0].name}」` : "首个状态"}，迭代与负责人需重新选择。
            </span>
          ) : null}
        </label>
        <label className="field jira-row">
          <span className="jira-label required">标题</span>
          <input
            value={title}
            maxLength={255}
            placeholder="例如：看板卡片支持右键快捷操作"
            onChange={(event) => setTitle(event.target.value)}
          />
        </label>

        <div className="field jira-row">
          <span className="jira-label">描述</span>
          <RichTextEditor
            value={description}
            issueId={issue.id}
            onChange={setDescription}
            placeholder="补充背景、验收标准或复现步骤（可选）"
            ariaLabel="问题描述编辑器"
          />
        </div>

        <div className="jira-grid">
          <label className="field jira-row">
            <span className="jira-label required">类型</span>
            <select value={type} onChange={(event) => setType(event.target.value as IssueType)}>
              {ISSUE_TYPES.map((item) => (
                <option key={item} value={item}>
                  {ISSUE_TYPE_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="field jira-row">
            <span className="jira-label required">优先级</span>
            <select value={priority} onChange={(event) => setPriority(event.target.value as IssuePriority)}>
              {PRIORITIES.map((item) => (
                <option key={item} value={item}>
                  {PRIORITY_LABEL[item]}
                </option>
              ))}
            </select>
          </label>
          <label className="field jira-row">
            <span className="jira-label required">状态</span>
            <select
              value={resolvedColumnId}
              onChange={(event) => setColumnId(event.target.value === "" ? "" : Number(event.target.value))}
            >
              {columns.map((column) => (
                <option key={column.id} value={column.id}>
                  {resolveDisplayStatusLabel(statusConfig, column.category, column.name)}
                </option>
              ))}
            </select>
          </label>
          <label className="field jira-row">
            <span className="jira-label">迭代</span>
            <select
              value={sprintId}
              onChange={(event) => setSprintId(event.target.value === "" ? "" : Number(event.target.value))}
            >
              <option value="">Backlog</option>
              {sprintOptions.map((sprint) => (
                <option key={sprint.id} value={sprint.id}>
                  {sprint.name}
                </option>
              ))}
            </select>
          </label>
          <label className="field jira-row">
            <span className="jira-label">负责人</span>
            <select
              value={assigneeId}
              onChange={(event) => setAssigneeId(event.target.value === "" ? "" : Number(event.target.value))}
            >
              <option value="">未分配</option>
              {members.map((member) => (
                <option key={member.user.id} value={member.user.id}>
                  {member.user.displayName}
                </option>
              ))}
            </select>
          </label>
          <label className="field jira-row">
            <span className="jira-label">故事点</span>
            <input
              type="number"
              min={0}
              max={100}
              value={storyPoints}
              placeholder="可选"
              onChange={(event) => setStoryPoints(event.target.value)}
            />
          </label>
          <label className="field jira-row">
            <span className="jira-label">截止日期</span>
            <input type="date" value={dueDate} onChange={(event) => setDueDate(event.target.value)} />
          </label>
          <label className="field field-checkbox jira-row">
            <span className="jira-label">自动执行</span>
            <span className="checkbox-line">
              <input type="checkbox" checked={autoExecute} onChange={(event) => setAutoExecute(event.target.checked)} />
              <span>自动 merge 代码并部署</span>
            </span>
          </label>
        </div>

        {saveIssue.isError ? <p className="form-error">{(saveIssue.error as Error).message}</p> : null}
      </form>
    </Modal>
  );
}
