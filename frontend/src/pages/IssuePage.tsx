import { useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router-dom";
import LegacyIssueRedirect from "../components/legacy-issue-redirect";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { apiDownload, apiRequest, apiUpload, saveBlob } from "../api";
import { useAuth } from "../app-context";
import {
  useIssueByKey,
  useIssueHistory,
  useProject,
  useProjects,
  useRefreshProject,
  useSprints
} from "../hooks/use-project-data";
import { ISSUE_TYPES, ISSUE_TYPE_LABEL, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import { parseIssueKey } from "../lib/issue-key";
import { fullTitle, stripTitlePrefix } from "../lib/issue-title";
import { copyText } from "../lib/clipboard";
import { DEFAULT_ACTIVITY_PAGE_SIZE, PAGE_SIZE_OPTIONS, paginate, pageNumbers } from "../lib/pagination";
import { daysUntil, formatDateInput, formatDateTime, formatFileSize, formatMonthDay, formatRelative } from "../lib/format";
import { withAttachmentTokens } from "../lib/rich-text";
import type { AttachmentDto, IssueDetail, IssuePriority, IssueType } from "../lib/types";
import { Avatar } from "../components/avatar";
import { PriorityBadge, TypeBadge } from "../components/badges";
import IssueCreateDialog from "../components/issue-create-dialog";
import ImagePreview from "../components/image-preview";
import { RichText } from "../components/rich-text";
import { RichTextEditor } from "../components/rich-text-editor";
import { SiteSwitcher } from "../components/site-switcher";
import UserBadge from "../components/user-badge";
import ScrollControls from "../components/scroll-controls";
import GlobalStatusStats from "../components/global-status-stats";
import { issueDetailPath } from "../hooks/use-open-issue";
import Modal from "../components/modal";
import { registerDropdownToggle } from "../lib/dropdown-registry";

interface CommentComposerProps {
  value: string;
  issueId: number;
  pending: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  formRef?: React.RefObject<HTMLDivElement | null>;
}

/** 评论输入区固定在评论列表下方，富文本框铺满评论区；发布按钮始终可见。 */
function CommentComposer({ value, issueId, pending, onChange, onSubmit, formRef }: CommentComposerProps) {
  return (
    <div className="comment-form" ref={formRef}>
      <div
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && value.trim()) onSubmit();
        }}
      >
        <RichTextEditor
          value={value}
          issueId={issueId}
          onChange={onChange}
          placeholder="写下你的评论，支持粘贴图片、代码块与链接"
          ariaLabel="评论编辑器"
        />
      </div>
      <div className="comment-form-actions">
        <button
          type="button"
          className="button primary"
          disabled={pending}
          onClick={onSubmit}
        >
          {pending ? "发布中…" : "发布评论"}
        </button>
      </div>
    </div>
  );
}

interface FormState {
  title: string;
  description: string;
  type: IssueType;
  priority: IssuePriority;
  columnId: number | "";
  sprintId: number | "";
  assigneeId: number | "";
  storyPoints: string;
  dueDate: string;
  autoExecute: boolean;
}

function toFormState(issue: IssueDetail): FormState {
  return {
    // 数据层只存纯标题；防御性去掉可能残留的 KEY-NUMBER 前缀，编辑框只显示可编辑部分。
    title: stripTitlePrefix(issue.title, issue.key),
    description: issue.description ?? "",
    type: issue.type,
    priority: issue.priority,
    columnId: issue.column.id,
    sprintId: issue.sprintId ?? "",
    assigneeId: issue.assignee?.id ?? "",
    storyPoints: issue.storyPoints == null ? "" : String(issue.storyPoints),
    dueDate: formatDateInput(issue.dueDate),
    autoExecute: issue.autoExecute
  };
}

interface IssueLocationState {
  from?: string;
}

/** AP-84: 旧 JIRA- 前缀链接的目标项目 Key 从数据库解析，不在代码中写死。 */
export default function IssuePage() {
  const { issueKey = "" } = useParams();
  const legacyMatch = /^JIRA-(\d+)$/.exec(issueKey);
  if (legacyMatch) return <LegacyIssueRedirect legacyNumber={legacyMatch[1]} />;
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { user, accountEmail, signOut } = useAuth();

  // URL 形如 /p/issues/WORKSPACE-38：从中解析出全局唯一的 issue key 与项目 key。
  const parsedKey = parseIssueKey(issueKey);
  const projectKey = parsedKey?.projectKey ?? "";

  const { data: issue, isLoading, error } = useIssueByKey(parsedKey ? issueKey : null);
  // 后端写操作仍按数字 id，从查询结果里取。
  const issueId = issue?.id ?? null;
  const refreshProject = useRefreshProject(projectKey);
  const { data: project } = useProject(projectKey);
  const { data: projects } = useProjects();
  const { data: sprints } = useSprints(projectKey);

  // 表单值从服务端数据派生：用户没改过时直接跟随最新详情，
  // 这样首帧就带标题，保存后 invalidate 也会自动回到服务端真实值。
  const [draft, setDraft] = useState<FormState | null>(null);
  const form = draft ?? (issue ? toFormState(issue) : null);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [copiedTitle, setCopiedTitle] = useState(false);
  const [titleSaved, setTitleSaved] = useState(false);
  // 描述默认只读展示（issue key 自动链接），可写成员点「编辑描述」才进入编辑器。
  const [editingDescription, setEditingDescription] = useState(false);
  // 评论默认按时间倒序（最新在前），用户可切换为正序。
  const [commentOrder, setCommentOrder] = useState<"desc" | "asc">("desc");
  const [editingCommentId, setEditingCommentId] = useState<number | null>(null);
  const [editingBody, setEditingBody] = useState("");
  // 评论 / 变更历史双页签，以及各自的客户端分页状态。
  const [activeTab, setActiveTab] = useState<"comments" | "history">("comments");
  const [commentPage, setCommentPage] = useState(1);
  const [commentPageSize, setCommentPageSize] = useState<number>(DEFAULT_ACTIVITY_PAGE_SIZE);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState<number>(DEFAULT_ACTIVITY_PAGE_SIZE);
  const [creatingIssue, setCreatingIssue] = useState(false);
  /** AP-65 返工：复制问题打开与新建一致的确认弹窗，仅预填标题和描述并可选择项目。 */
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  /** AP-63: 标题上方状态操作下拉与必填评论弹窗。 */
  const [statusMenuOpen, setStatusMenuOpen] = useState(false);
  const [statusTarget, setStatusTarget] = useState<{ id: number; name: string } | null>(null);
  const [statusComment, setStatusComment] = useState("");
  const [statusError, setStatusError] = useState("");
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentDto | null>(null);
  const commentFormRef = useRef<HTMLDivElement>(null);
  const scrollToComments = () => {
    commentFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
    commentFormRef.current?.querySelector<HTMLElement>("[contenteditable='true']")?.focus();
  };

  const handleCopyTitle = async () => {
    if (!form?.title || !issue) return;
    // 复制带上 KEY-NUMBER 前缀的完整标题。
    const ok = await copyText(fullTitle(form.title, issue.key));
    if (ok) {
      setCopiedTitle(true);
      window.setTimeout(() => setCopiedTitle(false), 1600);
    }
  };

  // 标题失焦自动保存：仅在可写、标题非空且确实变更时提交，避免无谓请求。
  const handleTitleBlur = () => {
    if (!canWrite || !form || !issue || saveIssue.isPending) return;
    const nextTitle = form.title.trim();
    if (!nextTitle || nextTitle === stripTitlePrefix(issue.title.trim(), issue.key)) return;
    saveIssue.mutate(
      { ...form, title: nextTitle },
      {
        onSuccess: () => {
          setTitleSaved(true);
          window.setTimeout(() => setTitleSaved(false), 1600);
        }
      }
    );
  };

  const canWrite = project ? project.myRole !== "Viewer" : false;
  const isAdmin = project?.myRole === "Admin";

  useEffect(() => {
    setDraft(null);
    setFormError("");
    setNotice("");
  }, [issue?.id, issue?.updatedAtUtc]);

  const goBack = () => {
    const from = (location.state as IssueLocationState | null)?.from;
    if (from) navigate(-1);
    else navigate(`/p/${projectKey}/board`, { replace: true });
  };

  const refreshIssue = () => {
    queryClient.invalidateQueries({ queryKey: ["issue", "key", issueKey] });
    queryClient.invalidateQueries({ queryKey: ["issue", issueId] });
    queryClient.invalidateQueries({ queryKey: ["issue", issueId, "history"] });
    refreshProject();
  };

  const saveIssue = useMutation({
    // 形参 snapshot：标题失焦自动保存时显式传入当前快照，避免依赖闭包里的旧 form。
    mutationFn: (snapshot?: FormState) => {
      const values = snapshot ?? form;
      if (!values) throw new Error("问题还没有加载完成。");
      return apiRequest(`/issues/${issueId}`, {
        method: "PUT",
        body: JSON.stringify({
          title: values.title,
          description: values.description || null,
          type: values.type,
          priority: values.priority,
          columnId: values.columnId === "" ? null : Number(values.columnId),
          sprintId: values.sprintId === "" ? null : Number(values.sprintId),
          assigneeId: values.assigneeId === "" ? null : Number(values.assigneeId),
          storyPoints: values.storyPoints === "" ? null : Number(values.storyPoints),
          dueDate: values.dueDate || null,
          autoExecute: values.autoExecute
        })
      });
    },
    onSuccess: () => {
      setFormError("");
      setNotice("已保存");
      refreshIssue();
    },
    onError: (mutationError: Error) => setFormError(mutationError.message)
  });

  /** AP-63: 状态变更必须填写评论，先写评论再保存状态，保证历史与评论一一对应。 */
  const changeStatusWithComment = useMutation({
    mutationFn: async (target: { id: number; name: string }) => {
      if (!form || !issueId) throw new Error("问题还没有加载完成。");
      const body = statusComment.trim();
      if (!body) throw new Error("变更状态必须填写评论。");
      await apiRequest(`/issues/${issueId}/comments`, {
        method: "POST",
        body: JSON.stringify({ body })
      });
      return apiRequest(`/issues/${issueId}`, {
        method: "PUT",
        body: JSON.stringify({
          title: form.title,
          description: form.description || null,
          type: form.type,
          priority: form.priority,
          columnId: target.id,
          sprintId: form.sprintId === "" ? null : Number(form.sprintId),
          assigneeId: form.assigneeId === "" ? null : Number(form.assigneeId),
          storyPoints: form.storyPoints === "" ? null : Number(form.storyPoints),
          dueDate: form.dueDate || null,
          autoExecute: form.autoExecute
        })
      });
    },
    onSuccess: () => {
      setStatusTarget(null);
      setStatusMenuOpen(false);
      setStatusComment("");
      setStatusError("");
      setNotice("状态已更新");
      refreshIssue();
    },
    onError: (mutationError: Error) => setStatusError(mutationError.message)
  });

  const addComment = useMutation({
    mutationFn: () =>
      apiRequest(`/issues/${issueId}/comments`, { method: "POST", body: JSON.stringify({ body: commentBody }) }),
    onSuccess: () => {
      setCommentBody("");
      setFormError("");
      refreshIssue();
    },
    onError: (mutationError: Error) => setFormError(mutationError.message)
  });

  const updateComment = useMutation({
    mutationFn: ({ id, body }: { id: number; body: string }) =>
      apiRequest(`/comments/${id}`, { method: "PUT", body: JSON.stringify({ body }) }),
    onSuccess: () => {
      setEditingCommentId(null);
      setEditingBody("");
      setFormError("");
      refreshIssue();
    },
    onError: (mutationError: Error) => setFormError(mutationError.message)
  });

  const deleteComment = useMutation({
    mutationFn: (commentId: number) => apiRequest(`/comments/${commentId}`, { method: "DELETE" }),
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message)
  });

  const uploadAttachment = useMutation({
    mutationFn: (file: File) => {
      const data = new FormData();
      data.append("file", file);
      return apiUpload(`/issues/${issueId}/attachments`, data);
    },
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message)
  });

  const deleteAttachment = useMutation({
    mutationFn: (attachmentId: number) => apiRequest(`/attachments/${attachmentId}`, { method: "DELETE" }),
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message)
  });

  const downloadAttachment = async (attachmentId: number, fileName: string) => {
    try {
      const { blob, fileName: serverName } = await apiDownload(`/attachments/${attachmentId}/download`);
      saveBlob(blob, serverName || fileName);
    } catch (downloadError) {
      setFormError((downloadError as Error).message);
    }
  };

  const update = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setDraft((current) => {
      const base = current ?? (issue ? toFormState(issue) : null);
      return base ? { ...base, [key]: value } : base;
    });

  const deadlineDays = daysUntil(issue?.dueDate);
  const sprintOptions = (sprints ?? []).filter((sprint) => sprint.state !== "Completed" || sprint.id === issue?.sprintId);
  const sortedComments = useMemo(() => {
    const list = [...(issue?.comments ?? [])];
    list.sort((a, b) => {
      const byTime = a.createdAtUtc.localeCompare(b.createdAtUtc) || a.id - b.id;
      return commentOrder === "desc" ? -byTime : byTime;
    });
    return list;
  }, [issue?.comments, commentOrder]);

  const pagedComments = useMemo(
    () => paginate(sortedComments, commentPage, commentPageSize),
    [sortedComments, commentPage, commentPageSize]
  );

  // 变更历史走服务端分页；切到该页签才请求，分页参数变化时自动刷新。
  const historyQuery = useIssueHistory(issueId, historyPage, historyPageSize, activeTab === "history");
  const historyResult = historyQuery.data;

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          {projectKey ? (
            <>
              <span className="crumb-divider">/</span>
              <Link className="project-crumb" to={`/p/${projectKey}/board`}>
                <span className="project-key">{projectKey}</span>
                <span className="project-name">{project?.name ?? "项目"}</span>
              </Link>
            </>
          ) : null}
        </div>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} />
        {/* AP-120: ticket 状态统计放在屏幕最上方的顶部栏居中位置，与首页/项目页一致 */}
        <GlobalStatusStats />
      </header>
      <main className="page-shell">
      <div className="issue-page">
      <div className="issue-topbar">
        <button type="button" className="button ghost small" onClick={goBack}>
          ← 返回
        </button>
        <span className="issue-topbar-key">{issue?.key ?? "问题详情"}</span>
        {issue ? (
          <>
            <span className="muted">·</span>
            <span className="muted">{issue.projectName}</span>
          </>
        ) : null}
      </div>

      {/* AP-111: 加载中先显示 loading，避免首帧误闪「问题不存在」；仅加载完成且确无数据时才提示不存在。 */}
      {isLoading ? (
        <div className="issue-loading">正在加载问题…</div>
      ) : error ? (
        <div className="panel empty-state">
          <h2>无法打开问题</h2>
          <p className="muted">{(error as Error).message}</p>
        </div>
      ) : !issue || issueId == null ? (
        <div className="panel empty-state">
          <h2>问题不存在</h2>
          <p className="muted">链接里的问题编号无效。</p>
        </div>
      ) : !form ? (
        <div className="issue-loading">正在加载问题…</div>
      ) : (
        <div className="issue-shell">
          <header className="issue-head">
            <div className="issue-keyline">
              <TypeBadge type={issue.type} compact />
              <span className="muted">{issue.projectName}</span>
            </div>

            {canWrite ? (
              <div className="issue-action-toolbar">
                <button
                  type="button"
                  className="button ghost small"
                  onClick={() => setCopyDialogOpen(true)}
                  title="复制标题与描述到新问题，可选择项目，状态默认 Draft"
                >
                  ＋ 复制问题
                </button>
                <details
                  className="status-action-dropdown"
                  open={statusMenuOpen}
                  onToggle={(event) => {
                    registerDropdownToggle(event.currentTarget);
                    setStatusMenuOpen(event.currentTarget.open);
                  }}
                >
                  <summary className="button ghost small" title="变更状态（需填写评论）">
                    状态操作 <span aria-hidden="true">▾</span>
                  </summary>
                  <div className="status-action-menu" role="menu">
                    {(project?.columns ?? []).filter((column) => column.id !== issue.column.id).map((column) => (
                      <button
                        key={column.id}
                        type="button"
                        role="menuitem"
                        className="status-action-option"
                        onClick={() => {
                          setStatusMenuOpen(false);
                          setStatusTarget({ id: column.id, name: column.name });
                          setStatusComment("");
                          setStatusError("");
                        }}
                      >
                        {column.category === "Closed" ? "关闭" : `转为 ${column.name}`}
                      </button>
                    ))}
                  </div>
                </details>
              </div>
            ) : null}

            <div className="issue-title-row">
              {/* KEY-NUMBER 前缀默认展示在标题前，只读不可编辑；复制时由 fullTitle 拼回完整标题。 */}
              <span className="issue-title-prefix">{issue.key}</span>
              <input
                className="issue-title"
                aria-label="问题标题"
                value={form.title}
                readOnly={!canWrite}
                onChange={(event) => update("title", event.target.value)}
                onBlur={handleTitleBlur}
              />
              {copiedTitle ? <span className="title-feedback">已复制</span> : null}
              {!copiedTitle && titleSaved ? <span className="title-feedback">已自动保存</span> : null}
              <button
                type="button"
                className="copy-title-button"
                title="复制完整标题"
                aria-label="复制标题"
                onClick={handleCopyTitle}
              >
                <svg
                  width="16"
                  height="16"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <rect x="9" y="9" width="12" height="12" rx="2" />
                  <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
                </svg>
              </button>
            </div>

            <div className="issue-badges">
              <TypeBadge type={form.type} />
              <PriorityBadge priority={form.priority} />
              <span className={`status-chip status-${issue.column.category.toLowerCase()}`}>{issue.column.name}</span>
              {issue.sprintName ? <span className="sprint-chip">{issue.sprintName}</span> : null}
              {deadlineDays != null ? (
                <span className={`due-chip ${deadlineDays < 0 ? "overdue" : deadlineDays <= 2 ? "soon" : ""}`}>
                  截止 {formatMonthDay(issue.dueDate)}
                  {deadlineDays < 0 ? "（已逾期）" : ""}
                </span>
              ) : null}
            </div>
          </header>

          <div className="issue-layout">
            <div className="issue-main">
              <section>
                <div className="section-heading">
                  <h3>描述</h3>
                  {canWrite && !editingDescription ? (
                    <button
                      type="button"
                      className="link-button"
                      onClick={() => setEditingDescription(true)}
                    >
                      编辑
                    </button>
                  ) : null}
                </div>
                {canWrite && editingDescription ? (
                  <RichTextEditor
                    value={form.description}
                    issueId={issueId}
                    onChange={(html) => update("description", html)}
                    onAttachmentUploaded={refreshIssue}
                    actions={
                      <button type="button" className="button primary small finish-description-button" onClick={() => setEditingDescription(false)}>
                        保存
                      </button>
                    }
                  />
                ) : (
                  <div className="issue-description-view">
                    <RichText value={form.description} />
                  </div>
                )}
              </section>

              <section className="issue-attachments-section">
                <div className="section-heading">
                  <h3>附件 · {issue.attachments.length}</h3>
                </div>
                <ul className="attachment-list">
                  {issue.attachments.length === 0 ? <li className="muted">暂无附件</li> : null}
                  {issue.attachments.map((attachment) => {
                    const isImage = attachment.contentType.startsWith("image/");
                    return (
                      <li key={attachment.id} className="attachment-item">
                        {isImage ? (
                          <button
                            type="button"
                            className="attachment-thumb"
                            title="预览图片"
                            onClick={() => setPreviewAttachment(attachment)}
                          >
                            <img src={withAttachmentTokens(`/api/attachments/${attachment.id}/download`)} alt={attachment.fileName} />
                          </button>
                        ) : null}
                        <div className="attachment-meta">
                          <button
                            type="button"
                            className="link-button"
                            onClick={() => downloadAttachment(attachment.id, attachment.fileName)}
                          >
                            {attachment.fileName}
                          </button>
                          <span className="muted">
                            {formatFileSize(attachment.sizeBytes)} · {attachment.uploader.displayName} ·{" "}
                            {formatRelative(attachment.createdAtUtc)}
                          </span>
                          {attachment.uploader.id === user?.id || isAdmin ? (
                            <button
                              type="button"
                              className="link-button danger"
                              onClick={() => deleteAttachment.mutate(attachment.id)}
                            >
                              删除
                            </button>
                          ) : null}
                        </div>
                      </li>
                    );
                  })}
                </ul>
                {canWrite ? (
                  <label className="upload-button">
                    <input
                      type="file"
                      hidden
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) uploadAttachment.mutate(file);
                        event.target.value = "";
                      }}
                    />
                    {uploadAttachment.isPending ? "上传中…" : "+ 上传附件（≤ 10 MB）"}
                  </label>
                ) : null}
              </section>

              <section className="activity-section">
                <div className="activity-tabs" role="tablist" aria-label="活动页签">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "comments"}
                    className={`activity-tab ${activeTab === "comments" ? "active" : ""}`}
                    onClick={() => setActiveTab("comments")}
                  >
                    评论 · {issue.comments.length}
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={activeTab === "history"}
                    className={`activity-tab ${activeTab === "history" ? "active" : ""}`}
                    onClick={() => setActiveTab("history")}
                  >
                    变更历史
                  </button>
                </div>

                {activeTab === "comments" ? (
                <div className="activity-panel" role="tabpanel">
                <div className="section-heading">
                  <span className="muted">共 {issue.comments.length} 条</span>
                  <button
                    type="button"
                    className="link-button"
                    title="切换评论排序"
                    onClick={() => setCommentOrder((current) => (current === "desc" ? "asc" : "desc"))}
                  >
                    {commentOrder === "desc" ? "最新在前 ↓" : "最早在前 ↑"}
                  </button>
                </div>
                <div className="comment-list">
                  {pagedComments.total === 0 ? <p className="muted">还没有评论，来补充一下上下文吧。</p> : null}
                  {pagedComments.items.map((comment) => (
                    <article key={comment.id} className="comment">
                      <Avatar user={comment.author} size={26} />
                      <div className="comment-body">
                        <header>
                          <strong>{comment.author.displayName}</strong>
                          <span className="muted">{formatRelative(comment.createdAtUtc)}</span>
                          {comment.author.id === user?.id && editingCommentId !== comment.id ? (
                            <button
                              type="button"
                              className="link-button"
                              onClick={() => {
                                setEditingCommentId(comment.id);
                                setEditingBody(comment.body);
                              }}
                            >
                              编辑
                            </button>
                          ) : null}
                          {comment.author.id === user?.id ? (
                            <button
                              type="button"
                              className="link-button danger"
                              onClick={() => deleteComment.mutate(comment.id)}
                            >
                              删除
                            </button>
                          ) : null}
                        </header>
                        {editingCommentId === comment.id ? (
                          <div className="comment-edit">
                            <div
                              onKeyDown={(event) => {
                                if (event.key === "Escape") {
                                  setEditingCommentId(null);
                                  setEditingBody("");
                                }
                                if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && editingBody.trim()) {
                                  updateComment.mutate({ id: comment.id, body: editingBody });
                                }
                              }}
                            >
                              <RichTextEditor
                                value={editingBody}
                                issueId={issueId}
                                onChange={setEditingBody}
                                placeholder="编辑评论，支持粘贴图片、代码块与链接"
                                ariaLabel="评论编辑编辑器"
                              />
                            </div>
                            <div className="comment-edit-actions">
                              <button
                                type="button"
                                className="button primary small"
                                disabled={!editingBody.trim() || updateComment.isPending}
                                onClick={() => updateComment.mutate({ id: comment.id, body: editingBody })}
                              >
                                {updateComment.isPending ? "保存中…" : "保存"}
                              </button>
                              <button
                                type="button"
                                className="button ghost small"
                                onClick={() => {
                                  setEditingCommentId(null);
                                  setEditingBody("");
                                }}
                              >
                                取消
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <RichText value={comment.body} />
                            {comment.updatedAtUtc ? <span className="muted comment-edited">已编辑</span> : null}
                          </>
                        )}
                      </div>
                    </article>
                  ))}
                </div>

                {canWrite ? (
                  <CommentComposer
                    value={commentBody}
                    issueId={issueId}
                    pending={addComment.isPending}
                    onChange={setCommentBody}
                    onSubmit={() => addComment.mutate()}
                    formRef={commentFormRef}
                  />
                ) : null}

                {pagedComments.total > 0 ? (
                  <div className="activity-pagination">
                    <span className="muted">第 {pagedComments.start}–{pagedComments.end} 条 / 共 {pagedComments.total} 条</span>
                    <div className="pagination-actions">
                      <button
                        type="button"
                        className="button ghost small"
                        disabled={pagedComments.page <= 1}
                        onClick={() => setCommentPage((p) => p - 1)}
                      >
                        上一页
                      </button>
                      <span className="muted">第 {pagedComments.page} / {pagedComments.totalPages} 页</span>
                      <button
                        type="button"
                        className="button ghost small"
                        disabled={pagedComments.page >= pagedComments.totalPages}
                        onClick={() => setCommentPage((p) => p + 1)}
                      >
                        下一页
                      </button>
                      <label className="pagination-size">
                        每页
                        <select
                          value={commentPageSize}
                          onChange={(event) => {
                            setCommentPageSize(Number(event.target.value));
                            setCommentPage(1);
                          }}
                        >
                          {PAGE_SIZE_OPTIONS.map((size) => (
                            <option key={size} value={size}>{size} 条</option>
                          ))}
                        </select>
                      </label>
                    </div>
                  </div>
                ) : null}
                </div>
                ) : (
                <div className="activity-panel" role="tabpanel">
                  {historyQuery.isLoading ? (
                    <p className="muted">正在加载变更历史…</p>
                  ) : historyQuery.isError ? (
                    <p className="form-error">{(historyQuery.error as Error).message}</p>
                  ) : !historyResult || historyResult.total === 0 ? (
                    <p className="muted">暂无字段变更记录。编辑问题字段后会自动记录在这里。</p>
                  ) : (
                    <>
                      <ul className="history-list">
                        {historyResult.items.map((item) => (
                          <li key={item.id} className="history-item">
                            <Avatar user={item.actor} size={26} />
                            <div className="history-body">
                              <header>
                                <strong>{item.actor.displayName}</strong>
                                <span className="muted">修改了 {item.fieldLabel}</span>
                                <span className="muted">{formatDateTime(item.createdAtUtc)}</span>
                              </header>
                              <div className="history-change">
                                <span className="history-old">{item.oldValue ?? "（空）"}</span>
                                <span className="history-arrow">→</span>
                                <span className="history-new">{item.newValue ?? "（空）"}</span>
                              </div>
                            </div>
                          </li>
                        ))}
                      </ul>
                      {historyResult.total > 0 ? (
                        <div className="activity-pagination">
                          <span className="muted">第 {historyResult.page} / {historyResult.totalPages} 页 · 共 {historyResult.total} 条</span>
                          <div className="pagination-actions">
                            <button
                              type="button"
                              className="button ghost small"
                              disabled={historyPage <= 1}
                              onClick={() => setHistoryPage((p) => p - 1)}
                            >
                              上一页
                            </button>
                            <button
                              type="button"
                              className="button ghost small"
                              disabled={historyPage >= historyResult.totalPages}
                              onClick={() => setHistoryPage((p) => p + 1)}
                            >
                              下一页
                            </button>
                            <label className="pagination-size">
                              每页
                              <select
                                value={historyPageSize}
                                onChange={(event) => {
                                  setHistoryPageSize(Number(event.target.value));
                                  setHistoryPage(1);
                                }}
                              >
                                {PAGE_SIZE_OPTIONS.map((size) => (
                                  <option key={size} value={size}>{size} 条</option>
                                ))}
                              </select>
                            </label>
                          </div>
                        </div>
                      ) : null}
                    </>
                  )}
                </div>
                )}
              </section>

            </div>

            <aside className="issue-side">
              <label className="field">
                <span>状态</span>
                <select
                  value={form.columnId}
                  disabled={!canWrite}
                  onChange={(event) => update("columnId", Number(event.target.value))}
                >
                  {project?.columns.map((column) => (
                    <option key={column.id} value={column.id}>
                      {column.name}
                    </option>
                  ))}
                </select>
              </label>

              <div className="field">
                <div className="field-label-row">
                  <span>负责人</span>
                  {canWrite && user && project?.members.some((member) => member.user.id === user.id) ? (
                    <button
                      type="button"
                      className="link-button tiny"
                      disabled={!form || form.assigneeId === user.id || saveIssue.isPending}
                      onClick={() => {
                        // AP-96 打回：分配给我后立即保存完整表单快照，不依赖再点「保存」。
                        const base = form ?? (issue ? toFormState(issue) : null);
                        if (!base) return;
                        const next = { ...base, assigneeId: user.id };
                        update("assigneeId", user.id);
                        saveIssue.mutate(next);
                      }}
                    >
                      分配给我
                    </button>
                  ) : null}
                </div>
                <select
                  aria-label="负责人"
                  value={form.assigneeId}
                  disabled={!canWrite}
                  onChange={(event) => update("assigneeId", event.target.value === "" ? "" : Number(event.target.value))}
                >
                  <option value="">未分配</option>
                  {project?.members.map((member) => (
                    <option key={member.user.id} value={member.user.id}>
                      {member.user.displayName}
                    </option>
                  ))}
                </select>
              </div>

              <label className="field">
                <span>迭代</span>
                <select
                  value={form.sprintId}
                  disabled={!canWrite}
                  onChange={(event) => update("sprintId", event.target.value === "" ? "" : Number(event.target.value))}
                >
                  <option value="">Backlog</option>
                  {sprintOptions.map((sprint) => (
                    <option key={sprint.id} value={sprint.id}>
                      {sprint.name}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>类型</span>
                <select value={form.type} disabled={!canWrite} onChange={(event) => update("type", event.target.value as IssueType)}>
                  {ISSUE_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {ISSUE_TYPE_LABEL[type]}
                    </option>
                  ))}
                </select>
              </label>

              <label className="field">
                <span>优先级</span>
                <select
                  value={form.priority}
                  disabled={!canWrite}
                  onChange={(event) => update("priority", event.target.value as IssuePriority)}
                >
                  {PRIORITIES.map((priority) => (
                    <option key={priority} value={priority}>
                      {PRIORITY_LABEL[priority]}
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
                  value={form.storyPoints}
                  readOnly={!canWrite}
                  onChange={(event) => update("storyPoints", event.target.value)}
                />
              </label>

              <label className="field">
                <span>截止日期</span>
                <input
                  type="date"
                  value={form.dueDate}
                  readOnly={!canWrite}
                  onChange={(event) => update("dueDate", event.target.value)}
                />
              </label>

              <label className="field field-checkbox">
                <span>自动执行</span>
                <span className="checkbox-line">
                  <input
                    type="checkbox"
                    checked={form.autoExecute}
                    disabled={!canWrite}
                    onChange={(event) => update("autoExecute", event.target.checked)}
                  />
                  <span>自动 merge 代码并部署</span>
                </span>
                <small className="muted">关闭时，agent 只把代码留在分支上，不自动合并与部署。</small>
              </label>

              <div className="issue-facts">
                <div>
                  <span className="muted">问题编号</span>
                  <span>{issue.key}</span>
                </div>
                <div>
                  <span className="muted">所属项目</span>
                  <span>{issue.projectName}</span>
                </div>
                <div>
                  <span className="muted">报告人</span>
                  <span className="fact-value">
                    <Avatar user={issue.reporter} size={18} /> {issue.reporter.displayName}
                  </span>
                </div>
                <div>
                  <span className="muted">创建于</span>
                  <span>{formatDateTime(issue.createdAtUtc)}</span>
                </div>
                <div>
                  <span className="muted">更新于</span>
                  <span>{formatRelative(issue.updatedAtUtc)}</span>
                </div>
                {issue.completedAtUtc ? (
                  <div>
                    <span className="muted">完成于</span>
                    <span>{formatDateTime(issue.completedAtUtc)}</span>
                  </div>
                ) : null}
              </div>
            </aside>
          </div>

          {formError ? <p className="form-error">{formError}</p> : null}
          {notice ? <p className="form-success">{notice}</p> : null}

          <footer className="issue-actions">
            {!canWrite ? <span className="muted">只读成员</span> : null}
            <div className="spacer" />
            <button type="button" className="button ghost" onClick={goBack}>
              返回
            </button>
            {canWrite ? (
              <button type="button" className="button primary" onClick={() => saveIssue.mutate()} disabled={saveIssue.isPending}>
                {saveIssue.isPending ? "保存中…" : "保存修改"}
              </button>
            ) : null}
          </footer>

          {/* JIRA-5: 发表评论按钮固定在视口右下角，滚动页面时保持不动，点击滚动到评论框。 */}
          {canWrite ? (
            <button type="button" className="float-comment-button" onClick={scrollToComments} title="发表评论">
              发表评论
            </button>
          ) : null}
        </div>
      )}

      {statusTarget ? (
        <Modal
          title={`变更状态到「${statusTarget.name}」`}
          subtitle="必须填写评论后才允许变更状态，评论将同步记录到问题下。"
          onClose={() => {
            setStatusTarget(null);
            setStatusError("");
          }}
          footer={
            <>
              <button
                type="button"
                className="button ghost"
                onClick={() => {
                  setStatusTarget(null);
                  setStatusError("");
                }}
              >
                取消
              </button>
              <button
                type="button"
                className="button primary"
                disabled={!statusComment.trim() || changeStatusWithComment.isPending}
                onClick={() => changeStatusWithComment.mutate(statusTarget)}
              >
                {changeStatusWithComment.isPending ? "提交中…" : "确认变更"}
              </button>
            </>
          }
        >
          <label className="field">
            <span>变更评论（必填）</span>
            <textarea
              aria-label="状态变更评论"
              rows={4}
              value={statusComment}
              placeholder="说明本次状态变更原因…"
              onChange={(event) => {
                setStatusComment(event.target.value);
                setStatusError("");
              }}
            />
          </label>
          {statusError ? <p className="form-error">{statusError}</p> : null}
        </Modal>
      ) : null}

      {creatingIssue ? (
        <IssueCreateDialog
          projectKey={projectKey}
          columns={project?.columns ?? []}
          sprints={sprints ?? []}
          members={project?.members ?? []}
          onClose={() => setCreatingIssue(false)}
          onCreated={(created) => navigate(issueDetailPath(created.key))}
        />
      ) : null}

      {copyDialogOpen && form ? (
        <IssueCreateDialog
          projectKey={projectKey}
          columns={project?.columns ?? []}
          sprints={sprints ?? []}
          members={project?.members ?? []}
          initialTitle={form.title}
          initialDescription={form.description}
          selectableProjects={(projects ?? []).map((item) => ({ key: item.key, name: item.name }))}
          onClose={() => setCopyDialogOpen(false)}
          onCreated={(created) => {
            refreshProject();
            navigate(issueDetailPath(created.key));
          }}
        />
      ) : null}

      {previewAttachment ? (
        <ImagePreview attachment={previewAttachment} onClose={() => setPreviewAttachment(null)} />
      ) : null}
      </div>
      </main>
      <ScrollControls />
    </div>
  );
}
