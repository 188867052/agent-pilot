import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, NavLink, useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { apiDownload, apiRequest, apiUpload, saveBlob } from "../api";
import { useAuth } from "../app-context";
import AppHeaderCenter from "../components/app-header-center";
import { Avatar } from "../components/avatar";
import { PRIORITY_GLYPH, TypeBadge } from "../components/badges";
import ImagePreview from "../components/image-preview";
import IssueCreateDialog from "../components/issue-create-dialog";
import IssueEditDialog from "../components/issue-edit-dialog";
import LegacyIssueRedirect from "../components/legacy-issue-redirect";
import NavTabIcon from "../components/nav-tab-icon";
import { PinIcon } from "../components/pin-icon";
import { RelatedIssues } from "../components/related-issues";
import { RichText } from "../components/rich-text";
import { RichTextEditor } from "../components/rich-text-editor-loader";
import ScrollControls from "../components/scroll-controls";
import { SiteSwitcher } from "../components/site-switcher";
import UserBadge from "../components/user-badge";
import { issueDetailPath } from "../hooks/use-open-issue";
import {
  useIssueByKey,
  useIssueHistory,
  useProject,
  useProjects,
  useRefreshProject,
  useSprints,
} from "../hooks/use-project-data";
import { copyText } from "../lib/clipboard";
import { ISSUE_TYPE_LABEL, ISSUE_TYPES, PRIORITIES, PRIORITY_LABEL } from "../lib/enums";
import {
  daysUntil,
  formatDateInput,
  formatDateTime,
  formatFileSize,
  formatMonthDay,
  formatRelative,
} from "../lib/format";
import { parseIssueKey } from "../lib/issue-key";
import { fullTitle, stripTitlePrefix } from "../lib/issue-title";
import { isNavVisible, PROJECT_NAV_ITEMS, SETTINGS_NAV_ITEM, useNavVisibility } from "../lib/nav-visibility";
import { DEFAULT_ACTIVITY_PAGE_SIZE, PAGE_SIZE_OPTIONS, paginate } from "../lib/pagination";
import { projectAccentStyle } from "../lib/project-color";
import { withAttachmentTokens } from "../lib/rich-text";
import { resolveDisplayStatusLabel, statusDisplayNameByLabel, useStatusConfig } from "../lib/status-config";
import type { AttachmentDto, IssueDetail, IssuePriority, IssueType } from "../lib/types";
import { AgentReadReceipt } from "./issue/agent-read-receipt";
import { CollapsibleDescription } from "./issue/collapsible-description";
import { CommentComposer } from "./issue/comment-composer";
import type { FormState } from "./issue/issue-form";

export { DESCRIPTION_COLLAPSE_HEIGHT } from "./issue/collapsible-description";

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
    autoExecute: issue.autoExecute,
  };
}

/** AP-174: 判断两份表单快照是否完全一致，一致时失焦不再发起保存请求。 */
function sameForm(a: FormState, b: FormState): boolean {
  return (Object.keys(a) as (keyof FormState)[]).every((key) => a[key] === b[key]);
}

interface IssueLocationState {
  from?: string;
}

/** AP-84: 旧 JIRA- 前缀链接的目标项目 Key 从数据库解析，不在代码中写死。 */
export default function IssuePage() {
  const { issueKey = "" } = useParams();
  const legacyMatch = /^JIRA-(\d+)$/.exec(issueKey);
  if (legacyMatch) return <LegacyIssueRedirect legacyNumber={legacyMatch[1]} />;
  return <IssueDetailPage issueKey={issueKey} />;
}

// AP-371 React Rules of Hooks：先分流旧链接，再在独立组件里无条件调用所有 hooks。
function IssueDetailPage({ issueKey }: { issueKey: string }) {
  const navigate = useNavigate();
  const location = useLocation();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const { user, accountEmail, signOut } = useAuth();

  // AP-216: URL 形如 /issues/WORKSPACE-38（旧 /p/issues/... 已重定向）：从中解析出全局唯一的 issue key 与项目 key。
  const parsedKey = parseIssueKey(issueKey);
  const projectKey = parsedKey?.projectKey ?? "";

  const { data: issue, isLoading, error } = useIssueByKey(parsedKey ? issueKey : null);
  // 后端写操作仍按数字 id，从查询结果里取。
  const issueId = issue?.id ?? null;
  const refreshProject = useRefreshProject(projectKey);
  const { data: project } = useProject(projectKey);
  const { data: projects } = useProjects();
  const { data: sprints } = useSprints(projectKey);
  const statusConfig = useStatusConfig();
  const visibility = useNavVisibility();

  // AP-329：浏览器 Tab 标题随当前项目与工单更新，便于多 Tab 切换时快速定位。
  useEffect(() => {
    const issueTitle = issue ? stripTitlePrefix(issue.title, issue.key) : "";
    document.title = issue
      ? `${project?.name ?? projectKey} · ${issue.key} · ${issueTitle}`
      : project
        ? `${project.name} · 项目管理`
        : "Agent Pilot · 项目管理";
    return () => {
      document.title = "Agent Pilot · 项目管理";
    };
  }, [issue, project, projectKey]);

  // 表单值从服务端数据派生：用户没改过时直接跟随最新详情，
  // 这样首帧就带标题，保存后 invalidate 也会自动回到服务端真实值。
  const [draft, setDraft] = useState<FormState | null>(null);
  const form = draft ?? (issue ? toFormState(issue) : null);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const [commentBody, setCommentBody] = useState("");
  const [copiedTitle, setCopiedTitle] = useState(false);
  const [titleSaved, setTitleSaved] = useState(false);
  // AP-174: 自动保存的串行队列状态。
  const saveBusyRef = useRef(false);
  const pendingSaveRef = useRef<{ snapshot: FormState; onSaved?: () => void } | null>(null);
  // 描述默认只读展示（issue key 自动链接），可写成员点「编辑描述」才进入编辑器。
  const [editingDescription, setEditingDescription] = useState(false);
  // AP-383：需求/总结文档链接改为图标标签 + textbox（框内 × 清除）+ 框外铅笔编辑图标，焦点离开自动保存。
  const [editingDocLink, setEditingDocLink] = useState(false);
  const [docLinkDraft, setDocLinkDraft] = useState("");
  const [docLinkError, setDocLinkError] = useState("");
  const docLinkInputRef = useRef<HTMLInputElement | null>(null);
  // 评论默认按时间倒序（最新在前），用户可切换为正序。
  const [commentOrder, setCommentOrder] = useState<"desc" | "asc">("desc");
  const [editingCommentId, setEditingCommentId] = useState<number | null>(null);
  const [editingBody, setEditingBody] = useState("");
  // 评论 / 变更历史双页签，以及各自的客户端分页状态。
  const [activeTab, setActiveTab] = useState<"comments" | "history">("comments");
  const [commentPage, setCommentPage] = useState(1);
  const [commentPageSize, setCommentPageSize] = useState<number>(DEFAULT_ACTIVITY_PAGE_SIZE);
  // AP-322：评论 ID 定位 / 搜索 / 置顶高亮。
  const [commentSearch, setCommentSearch] = useState("");
  const [highlightedCommentId, setHighlightedCommentId] = useState<number | null>(null);
  const appliedCommentRef = useRef<string | null>(null);
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState<number>(DEFAULT_ACTIVITY_PAGE_SIZE);
  const [creatingIssue, setCreatingIssue] = useState(false);
  /** AP-65 返工：复制问题打开与新建一致的确认弹窗，仅预填标题和描述并可选择项目。 */
  const [copyDialogOpen, setCopyDialogOpen] = useState(false);
  /** AP-385 返工：工具栏「更多」下拉菜单的开合状态（复制问题收进菜单）。 */
  const [moreMenuOpen, setMoreMenuOpen] = useState(false);
  const moreMenuRef = useRef<HTMLDivElement>(null);
  /** AP-212：编辑弹窗——整单字段编辑并可在弹窗内迁移项目。 */
  const [editDialogOpen, setEditDialogOpen] = useState(false);
  const [previewAttachment, setPreviewAttachment] = useState<AttachmentDto | null>(null);
  const commentFormRef = useRef<HTMLDivElement>(null);

  const handleCopyTitle = async () => {
    if (!form?.title || !issue) return;
    // 复制带上 KEY-NUMBER 前缀的完整标题。
    const ok = await copyText(fullTitle(form.title, issue.key));
    if (ok) {
      setCopiedTitle(true);
      window.setTimeout(() => setCopiedTitle(false), 1600);
    }
  };

  /** AP-385: 「添加评论」按钮与 m 快捷键——滚动并聚焦到评论输入框。 */
  const focusCommentBox = () => {
    const box = commentFormRef.current;
    if (!box) return;
    box.scrollIntoView?.({ behavior: "smooth", block: "center" });
    box.querySelector<HTMLElement>(".rich-editor [contenteditable], .rich-editor textarea, textarea")?.focus();
  };

  // AP-385 返工：「更多」下拉——点击外部或按 Esc 关闭。
  useEffect(() => {
    if (!moreMenuOpen) return undefined;
    const onPointerDown = (event: MouseEvent) => {
      if (moreMenuRef.current && !moreMenuRef.current.contains(event.target as Node)) setMoreMenuOpen(false);
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMoreMenuOpen(false);
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [moreMenuOpen]);

  // AP-385: Jira 习惯——在非输入场景按 m 直达评论框。
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "m" || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      event.preventDefault();
      focusCommentBox();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [issue?.id]);

  // AP-174: 标题失焦自动保存：仅在可写、标题非空且确实变更时提交，避免无谓请求。
  const handleTitleBlur = () => {
    if (!canWrite || !form || !issue) return;
    const nextTitle = form.title.trim();
    if (!nextTitle) {
      // 标题被清空时不提交空标题，回退到服务端已保存的值。
      setDraft(null);
      return;
    }
    if (nextTitle === stripTitlePrefix(issue.title.trim(), issue.key)) return;
    autoSave({ title: nextTitle }, () => {
      setTitleSaved(true);
      window.setTimeout(() => setTitleSaved(false), 1600);
    });
  };

  const canWrite = project ? project.myRole !== "Viewer" : false;
  const isAdmin = project?.myRole === "Admin";

  useEffect(() => {
    setDraft(null);
    setFormError("");
    setNotice("");
  }, [issue?.id]);

  // AP-174: 自动保存后服务端快照会刷新（updatedAtUtc 变化）。若用户此刻正有未落库的输入（草稿与服务端不一致），
  // 保留草稿，避免上一次保存的回包把正在编辑的字段冲掉；草稿与服务端一致时才回落到服务端值。
  useEffect(() => {
    setDraft((current) => {
      if (!current || !issue) return null;
      return sameForm(current, toFormState(issue)) ? null : current;
    });
    setFormError("");
    setNotice("");
  }, [issue?.updatedAtUtc]);

  const goBack = () => {
    const from = (location.state as IssueLocationState | null)?.from;
    if (from) navigate(-1);
    else navigate(`/${projectKey}/board`, { replace: true });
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
          autoExecute: values.autoExecute,
        }),
      });
    },
    onSuccess: () => {
      setFormError("");
      setNotice("已保存");
      refreshIssue();
    },
    onError: (mutationError: Error) => setFormError(mutationError.message),
  });

  // AP-383：只提交需求/总结文档链接，避免整单快照覆盖描述或其他字段。
  const saveDocLink = useMutation({
    mutationFn: (url: string | null) =>
      apiRequest(`/issues/${issueId}`, {
        method: "PUT",
        body: JSON.stringify({ documentationUrl: url }),
      }),
    onSuccess: () => {
      setEditingDocLink(false);
      setDocLinkError("");
      refreshIssue();
    },
    onError: (mutationError: Error) => setDocLinkError(mutationError.message),
  });
  // 焦点离开时自动保存：内容无变化则只退出编辑态，避免无意义的 PUT。
  const commitDocLinkOnBlur = (currentUrl: string | null | undefined) => {
    if (!editingDocLink || !canWrite) return;
    const next = docLinkDraft.trim() || null;
    const current = currentUrl?.trim() || null;
    setEditingDocLink(false);
    if (next !== current) {
      saveDocLink.mutate(next);
    }
  };

  // AP-174: 字段保存串行化。上一次保存还没结束时，新的快照排队等待，避免并发 PUT 相互覆盖。
  const runSave = (snapshot: FormState, onSaved?: () => void) => {
    if (saveBusyRef.current) {
      pendingSaveRef.current = { snapshot, onSaved };
      return;
    }
    saveBusyRef.current = true;
    saveIssue.mutate(snapshot, {
      onSuccess: () => onSaved?.(),
      onSettled: () => {
        saveBusyRef.current = false;
        const queued = pendingSaveRef.current;
        pendingSaveRef.current = null;
        if (queued) runSave(queued.snapshot, queued.onSaved);
      },
    });
  };

  /**
   * AP-174: 字段编辑完成（失焦 / 选项切换）即自动保存，详情页不再有底部「保存修改」按钮。
   * patch 为空表示「把当前草稿里已改动的值与服务端快照比对后保存」。
   */
  const autoSave = (patch?: Partial<FormState>, onSaved?: () => void) => {
    if (!canWrite || !issue) return;
    const persisted = toFormState(issue);
    const next = { ...(draft ?? persisted), ...patch };
    setDraft(next);
    if (sameForm(next, persisted)) return;
    runSave(next, onSaved);
  };

  const addComment = useMutation({
    mutationFn: () =>
      apiRequest(`/issues/${issueId}/comments`, { method: "POST", body: JSON.stringify({ body: commentBody }) }),
    onSuccess: () => {
      setCommentBody("");
      setFormError("");
      refreshIssue();
    },
    onError: (mutationError: Error) => setFormError(mutationError.message),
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
    onError: (mutationError: Error) => setFormError(mutationError.message),
  });

  const deleteComment = useMutation({
    mutationFn: (commentId: number) => apiRequest(`/comments/${commentId}`, { method: "DELETE" }),
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message),
  });

  // AP-326：详情页 hotfix 开关（仅项目管理员可切换）。
  const toggleHotfix = useMutation({
    mutationFn: (isHotfix: boolean) =>
      apiRequest(`/issues/${issueId}/hotfix`, { method: "PUT", body: JSON.stringify({ isHotfix }) }),
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message),
  });

  const pinComment = useMutation({
    mutationFn: ({ id, isPinned }: { id: number; isPinned: boolean }) =>
      apiRequest(`/comments/${id}/pin`, { method: "PUT", body: JSON.stringify({ isPinned }) }),
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message),
  });

  const uploadAttachment = useMutation({
    mutationFn: (file: File) => {
      const data = new FormData();
      data.append("file", file);
      return apiUpload(`/issues/${issueId}/attachments`, data);
    },
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message),
  });

  const deleteAttachment = useMutation({
    mutationFn: (attachmentId: number) => apiRequest(`/attachments/${attachmentId}`, { method: "DELETE" }),
    onSuccess: refreshIssue,
    onError: (mutationError: Error) => setFormError(mutationError.message),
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
  // AP-165/AP-268/AP-363: 已关闭（Closed）/ 待验收（PendingReview）/ 待发布（PendingRelease）/ 待测试（Testing）的 issue 不再提示逾期。
  const issueFinished =
    issue?.column.category === "Closed" ||
    issue?.column.category === "PendingReview" ||
    issue?.column.category === "PendingRelease" ||
    issue?.column.category === "Testing";
  const overdue = deadlineDays != null && deadlineDays < 0 && !issueFinished;
  // AP-172/AP-268: 「待验收」状态（PendingReview 类别，或显示文字为旧配置的「待验证」）提供一键关闭的目标列（已关闭）。
  const closedColumn = project?.columns.find((column) => column.category === "Closed");
  const selectedColumn = form
    ? project?.columns.find((column) => String(column.id) === String(form.columnId))
    : undefined;
  const currentStatusLabel = selectedColumn
    ? resolveDisplayStatusLabel(statusConfig, selectedColumn.category, selectedColumn.name)
    : issue
      ? resolveDisplayStatusLabel(statusConfig, issue.column.category, issue.column.name)
      : "";
  const currentStatusCategory = selectedColumn?.category ?? issue?.column.category;
  const showQuickClose =
    (currentStatusCategory === "PendingReview" || currentStatusLabel === "待验证") && Boolean(closedColumn);
  const sprintOptions = (sprints ?? []).filter(
    (sprint) => sprint.state !== "Completed" || sprint.id === issue?.sprintId,
  );
  const sortedComments = useMemo(() => {
    const list = [...(issue?.comments ?? [])];
    list.sort((a, b) => {
      // AP-322：置顶评论始终排在前面，其余按时间正/倒序。
      const byPinned = Number(Boolean(b.isPinned)) - Number(Boolean(a.isPinned));
      if (byPinned !== 0) return byPinned;
      const byTime = a.createdAtUtc.localeCompare(b.createdAtUtc) || a.id - b.id;
      return commentOrder === "desc" ? -byTime : byTime;
    });
    return list;
  }, [issue?.comments, commentOrder]);

  const filteredComments = useMemo(() => {
    const query = commentSearch.trim().toLowerCase();
    if (!query) return sortedComments;
    return sortedComments.filter((item) => String(item.id).includes(query) || item.body.toLowerCase().includes(query));
  }, [sortedComments, commentSearch]);

  const pagedComments = useMemo(
    () => paginate(filteredComments, commentPage, commentPageSize),
    [filteredComments, commentPage, commentPageSize],
  );

  /** AP-322：定位某条数据库评论 ID（自动切到评论页签、清空搜索、翻到所在页并滚动高亮）。 */
  const jumpToComment = (commentId: number) => {
    const index = sortedComments.findIndex((item) => item.id === commentId);
    if (index < 0) return;
    setActiveTab("comments");
    setCommentSearch("");
    setCommentPage(Math.floor(index / commentPageSize) + 1);
    setHighlightedCommentId(commentId);
    appliedCommentRef.current = `${issueId}:${commentId}`;
    const next = new URLSearchParams(searchParams);
    next.set("comment", String(commentId));
    setSearchParams(next, { replace: true });
  };

  const urlCommentId = Number(searchParams.get("comment"));
  useEffect(() => {
    if (!issueId || !Number.isInteger(urlCommentId) || urlCommentId <= 0) return;
    if (appliedCommentRef.current === `${issueId}:${urlCommentId}`) return;
    if (!sortedComments.some((item) => item.id === urlCommentId)) return;
    jumpToComment(urlCommentId);
  }, [issueId, urlCommentId, sortedComments]);

  useEffect(() => {
    if (highlightedCommentId == null || activeTab !== "comments") return;
    const timer = window.setTimeout(() => {
      const element = document.querySelector(`[data-comment-anchor="${highlightedCommentId}"]`);
      element?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 60);
    const clear = window.setTimeout(() => setHighlightedCommentId(null), 3600);
    return () => {
      window.clearTimeout(timer);
      window.clearTimeout(clear);
    };
  }, [highlightedCommentId, activeTab, commentPage]);

  // 变更历史走服务端分页；切到该页签才请求，分页参数变化时自动刷新。
  const historyQuery = useIssueHistory(issueId, historyPage, historyPageSize, activeTab === "history");
  const historyResult = historyQuery.data;

  // AP-204: 变更历史里状态字段的旧值/新值也统一走状态显示解析入口，避免残留英文列名。
  const renderHistoryValue = (field: string, value: string | null) => {
    if (value == null) return "（空）";
    return field === "columnId" ? (statusDisplayNameByLabel(statusConfig, value) ?? value) : value;
  };

  return (
    <div className="app-shell">
      <header className="app-header">
        <div className="app-header-left">
          <SiteSwitcher />
          {projectKey ? (
            <>
              <span className="crumb-divider">/</span>
              <Link className="project-crumb" to={`/${projectKey}/board`}>
                {/* AP-210: 导航栏不再显示项目名称文字，仅保留项目 Key 徽章 icon */}
                <span className="project-key accent" style={projectAccentStyle(projectKey)}>
                  {projectKey}
                </span>
              </Link>
              {/* AP-184: 顶部面包屑旁不再显示角色徽标（管理员/成员/只读） */}
            </>
          ) : null}
        </div>
        {/* AP-157: 详情页顶部导航；AP-291: 与项目页/全局页一致，视图导航紧邻状态统计左侧，整组屏幕居中。 */}
        <AppHeaderCenter>
          {projectKey ? (
            <nav className="project-tabs issue-project-tabs" aria-label="项目导航">
              {/* AP-231: 「设置」「关于」已收进右上角三点菜单。 */}
              {PROJECT_NAV_ITEMS.map((item) => (
                <NavLink key={item.to} to={`/${projectKey}/${item.to}`} className="tab">
                  <NavTabIcon kind={item.icon} />
                  {item.label}
                </NavLink>
              ))}
              {isNavVisible(visibility, SETTINGS_NAV_ITEM.key) ? (
                <NavLink to={SETTINGS_NAV_ITEM.to} className="tab">
                  <NavTabIcon kind={SETTINGS_NAV_ITEM.icon} />
                  {SETTINGS_NAV_ITEM.label}
                </NavLink>
              ) : null}
            </nav>
          ) : null}
        </AppHeaderCenter>
        <UserBadge user={user} accountEmail={accountEmail} onSignOut={signOut} projectKey={projectKey || undefined} />
      </header>
      <main className="page-shell">
        <div className="issue-page">
          {/* AP-278: 去掉卡片上方的「返回 + key · 项目名」顶栏，返回按钮移入卡片左上角（标题上方）。 */}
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
                {/* AP-278: 去掉卡片内的项目徽标（keyline），返回按钮放在卡片左上角、标题上方。 */}
                <div className="issue-head-top">
                  <button type="button" className="button ghost small issue-back-button" onClick={goBack}>
                    ← 返回
                  </button>
                </div>

                <div className="issue-title-row">
                  {/* KEY-NUMBER 前缀默认展示在标题前，只读不可编辑；复制时由 fullTitle 拼回完整标题。 */}
                  {/* AP-385 返工：标题前只显示类型 icon（带 tooltip），类型编辑统一在「编辑」弹窗内。 */}
                  <span className="issue-title-type-icon">
                    <TypeBadge type={form.type} compact />
                  </span>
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

                {/* AP-385 返工：操作按钮与优先级/状态控件统一放在同一排。 */}
                <div className="issue-action-row">
                  {canWrite ? (
                    <div className="issue-jira-toolbar">
                      <button
                        type="button"
                        className="button ghost small"
                        aria-label="编辑工单"
                        onClick={() => setEditDialogOpen(true)}
                        title="编辑该问题的全部字段，并可迁移到其他项目"
                      >
                        编辑
                      </button>
                      <button
                        type="button"
                        className="button ghost small"
                        onClick={focusCommentBox}
                        title="定位到评论输入框"
                      >
                        添加评论
                      </button>
                      <div className="issue-more-menu" ref={moreMenuRef}>
                        <button
                          type="button"
                          className="button ghost small issue-more-trigger"
                          aria-label="更多"
                          aria-haspopup="menu"
                          aria-expanded={moreMenuOpen}
                          title="更多操作"
                          onClick={() => setMoreMenuOpen((open) => !open)}
                        >
                          更多
                          <svg
                            className="issue-more-caret"
                            width="12"
                            height="12"
                            viewBox="0 0 24 24"
                            fill="none"
                            stroke="currentColor"
                            strokeWidth="2.4"
                            strokeLinecap="round"
                            strokeLinejoin="round"
                            aria-hidden="true"
                          >
                            <path d="M6 9l6 6 6-6" />
                          </svg>
                        </button>
                        {moreMenuOpen ? (
                          <div className="issue-more-popover" role="menu" aria-label="更多操作">
                            <button
                              type="button"
                              role="menuitem"
                              onClick={() => {
                                setMoreMenuOpen(false);
                                setCopyDialogOpen(true);
                              }}
                              title="复制标题与描述到新问题，可选择项目，状态默认 Draft"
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
                              复制问题
                            </button>
                          </div>
                        ) : null}
                      </div>
                    </div>
                  ) : null}

                  <div className="issue-badges">
                    {/* AP-325: 标题行优先级徽章改为可直接下拉修改（同状态框），右侧属性区不再重复展示优先级 */}
                    <select
                      className={`priority-select priority-${form.priority.toLowerCase()}`}
                      aria-label="优先级"
                      title={`优先级：${PRIORITY_LABEL[form.priority]}`}
                      value={form.priority}
                      disabled={!canWrite || saveIssue.isPending}
                      onChange={(event) => autoSave({ priority: event.target.value as IssuePriority })}
                    >
                      {PRIORITIES.map((priority) => (
                        <option key={priority} value={priority}>
                          {PRIORITY_GLYPH[priority]} {PRIORITY_LABEL[priority]}
                        </option>
                      ))}
                    </select>
                    {/* AP-166: 标题下方状态徽章中文展示并可直接下拉修改（保存即生效） */}
                    <select
                      className={`status-chip status-select status-${issue.column.category.toLowerCase()}`}
                      aria-label="状态"
                      value={form.columnId}
                      disabled={!canWrite || saveIssue.isPending}
                      onChange={(event) => {
                        const nextColumnId = Number(event.target.value);
                        // AP-174: 状态切换后立即自动保存。
                        autoSave({ columnId: nextColumnId });
                      }}
                    >
                      {/* AP-294：详情页状态下拉始终列出项目全部状态，不受看板「状态卡片显示设置」的隐藏开关影响，
                    避免在隐藏过某些看板列后这里缺少「待发布」「已关闭」等选项。 */}
                      {project?.columns.map((column) => (
                        <option key={column.id} value={column.id}>
                          {resolveDisplayStatusLabel(statusConfig, column.category, column.name)}
                        </option>
                      ))}
                    </select>
                    {/* AP-326: hotfix 标记——管理员可在详情页直接切换，hotfix 工单合并后单发部署不等批次 */}
                    {isAdmin ? (
                      <button
                        type="button"
                        className={`hotfix-toggle${issue.isHotfix ? " active" : ""}`}
                        aria-pressed={Boolean(issue.isHotfix)}
                        aria-label={issue.isHotfix ? "取消 hotfix 标记" : "设为 hotfix"}
                        title={
                          issue.isHotfix
                            ? "当前为 hotfix：合并后立即单发部署；点击取消"
                            : "设为 hotfix：合并后立即单发部署，不等批次发布"
                        }
                        disabled={toggleHotfix.isPending}
                        onClick={() => toggleHotfix.mutate(!issue.isHotfix)}
                      >
                        <span aria-hidden="true">🔥</span>
                      </button>
                    ) : issue.isHotfix ? (
                      <span className="hotfix-toggle active" title="hotfix：合并后立即单发部署">
                        🔥
                      </span>
                    ) : null}
                    {/* AP-172: 处于「待验证」状态时提供一键【关闭】快捷按钮。 */}
                    {showQuickClose && closedColumn ? (
                      <button
                        type="button"
                        className="button small ghost status-close-quick"
                        disabled={!canWrite || saveIssue.isPending}
                        title="把状态直接改为已关闭"
                        onClick={() => {
                          autoSave({ columnId: closedColumn.id });
                        }}
                      >
                        关闭
                      </button>
                    ) : null}
                    {issue.sprintName ? <span className="sprint-chip">{issue.sprintName}</span> : null}
                    {deadlineDays != null ? (
                      <span className={`due-chip ${overdue ? "overdue" : deadlineDays <= 2 ? "soon" : ""}`}>
                        截止 {formatMonthDay(issue.dueDate)}
                        {overdue ? "（已逾期）" : ""}
                      </span>
                    ) : null}
                  </div>
                </div>
              </header>

              <div className="issue-layout">
                <div className="issue-main">
                  <section className="issue-doc-section">
                    {/* AP-383：只保留需求/总结文档链接一行——文档图标标签 + textbox + 框内图标按钮 + tooltip，可编辑。 */}
                    <div className="issue-doc-links">
                      <div className="issue-doc-link-row">
                        <span
                          className="issue-doc-link-label"
                          role="img"
                          title="需求/总结文档链接"
                          aria-label="需求/总结文档链接"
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
                            <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                            <polyline points="14 2 14 8 20 8" />
                            <line x1="8" y1="13" x2="16" y2="13" />
                            <line x1="8" y1="17" x2="14" y2="17" />
                          </svg>
                        </span>
                        <div className="issue-doc-link-box">
                          <input
                            ref={docLinkInputRef}
                            type="text"
                            className="issue-doc-link-input"
                            aria-label="需求/总结文档链接"
                            title={issue.documentationUrl || "需求/总结文档链接"}
                            placeholder="填入需求/总结文档链接"
                            value={editingDocLink ? docLinkDraft : (issue.documentationUrl ?? "")}
                            readOnly={!canWrite || !editingDocLink}
                            onChange={(event) => setDocLinkDraft(event.target.value)}
                            onBlur={() => commitDocLinkOnBlur(issue.documentationUrl)}
                            onKeyDown={(event) => {
                              if (event.key === "Enter" && editingDocLink) {
                                event.currentTarget.blur();
                              } else if (event.key === "Escape" && editingDocLink) {
                                setEditingDocLink(false);
                                setDocLinkError("");
                              }
                            }}
                          />
                          {canWrite ? (
                            <button
                              type="button"
                              className="issue-doc-link-icon-button"
                              title="清除需求/总结文档链接内容"
                              aria-label="清除需求/总结文档链接内容"
                              disabled={saveDocLink.isPending}
                              onMouseDown={(event) => event.preventDefault()}
                              onClick={() => {
                                setEditingDocLink(false);
                                setDocLinkDraft("");
                                setDocLinkError("");
                                if (issue.documentationUrl) {
                                  saveDocLink.mutate(null);
                                }
                              }}
                            >
                              <span aria-hidden="true">×</span>
                            </button>
                          ) : null}
                        </div>
                        {canWrite ? (
                          <button
                            type="button"
                            className="issue-doc-link-icon-button issue-doc-link-edit-button"
                            title="编辑需求/总结文档链接"
                            aria-label="编辑需求/总结文档链接"
                            onClick={() => {
                              setDocLinkDraft(issue.documentationUrl ?? "");
                              setDocLinkError("");
                              setEditingDocLink(true);
                              requestAnimationFrame(() => docLinkInputRef.current?.focus());
                            }}
                          >
                            <svg
                              width="15"
                              height="15"
                              viewBox="0 0 24 24"
                              fill="none"
                              stroke="currentColor"
                              strokeWidth="1.8"
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              aria-hidden="true"
                            >
                              <path d="M12 20h9" />
                              <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
                            </svg>
                          </button>
                        ) : null}
                      </div>
                      {docLinkError ? <span className="form-error inline">{docLinkError}</span> : null}
                    </div>
                  </section>
                  <section>
                    <div className="section-heading">
                      <h3>描述</h3>
                      {canWrite && !editingDescription ? (
                        <button type="button" className="link-button" onClick={() => setEditingDescription(true)}>
                          编辑
                        </button>
                      ) : null}
                    </div>
                    {canWrite && editingDescription ? (
                      <div
                        className="description-editor-wrap"
                        // AP-174: 描述编辑完离开编辑器（焦点移到编辑器之外）即自动保存，无需点保存按钮。
                        onBlur={(event) => {
                          const nextFocus = event.relatedTarget as Node | null;
                          if (nextFocus && event.currentTarget.contains(nextFocus)) return;
                          autoSave();
                        }}
                      >
                        <RichTextEditor
                          value={form.description}
                          issueId={issueId}
                          onChange={(html) => update("description", html)}
                          onAttachmentUploaded={refreshIssue}
                          actions={
                            <button
                              type="button"
                              className="button primary small finish-description-button"
                              onClick={() => {
                                autoSave();
                                setEditingDescription(false);
                              }}
                            >
                              完成
                            </button>
                          }
                        />
                      </div>
                    ) : (
                      <CollapsibleDescription html={form.description} />
                    )}
                  </section>

                  <section className="issue-attachments-section">
                    <div className="section-heading">
                      <h3>附件 · {issue.attachments.length}</h3>
                      {canWrite ? (
                        <label
                          className="upload-button upload-icon-button"
                          title={uploadAttachment.isPending ? "上传中…" : "上传附件（≤ 10 MB）"}
                          aria-label="上传附件（≤ 10 MB）"
                        >
                          <input
                            type="file"
                            hidden
                            onChange={(event) => {
                              const file = event.target.files?.[0];
                              if (file) uploadAttachment.mutate(file);
                              event.target.value = "";
                            }}
                          />
                          <span aria-hidden="true">＋</span>
                        </label>
                      ) : null}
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
                                <img
                                  src={withAttachmentTokens(`/api/attachments/${attachment.id}/download`)}
                                  alt={attachment.fileName}
                                />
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
                  </section>

                  {/* AP-227：相关工单显示在附件下方、评论上方。 */}
                  <RelatedIssues issueId={issueId} canWrite={canWrite} />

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
                      <div
                        className="activity-panel"
                        role="tabpanel"
                        onClick={(event) => {
                          // AP-322：点击正文里的评论 ID 引用或卡片上的 #ID 链接就跳转定位。
                          const target = event.target as HTMLElement | null;
                          const ref = target?.closest<HTMLAnchorElement>("a[data-comment-id]");
                          if (!ref) return;
                          const commentId = Number(ref.dataset.commentId);
                          if (Number.isInteger(commentId) && commentId > 0) {
                            event.preventDefault();
                            jumpToComment(commentId);
                          }
                        }}
                      >
                        <div className="section-heading">
                          <span className="muted">
                            共 {issue.comments.length} 条
                            {commentSearch.trim() ? ` · 匹配 ${filteredComments.length} 条` : ""}
                          </span>
                          <div className="comment-tools">
                            <input
                              type="search"
                              className="comment-search"
                              aria-label="搜索评论 ID 或内容"
                              placeholder="搜索评论 ID 或内容，如 2871"
                              value={commentSearch}
                              onChange={(event) => {
                                setCommentSearch(event.target.value);
                                setCommentPage(1);
                              }}
                            />
                            <button
                              type="button"
                              className="link-button"
                              title="切换评论排序"
                              onClick={() => setCommentOrder((current) => (current === "desc" ? "asc" : "desc"))}
                            >
                              {commentOrder === "desc" ? "最新在前 ↓" : "最早在前 ↑"}
                            </button>
                          </div>
                        </div>
                        <div className="comment-list">
                          {pagedComments.total === 0 ? (
                            <p className="muted">
                              {commentSearch.trim() ? "没有匹配的评论。" : "还没有评论，来补充一下上下文吧。"}
                            </p>
                          ) : null}
                          {pagedComments.items.map((comment) => (
                            <article
                              key={comment.id}
                              data-comment-anchor={comment.id}
                              className={`comment${comment.isPinned ? " pinned" : ""}${highlightedCommentId === comment.id ? " highlighted" : ""}`}
                            >
                              <Avatar user={comment.author} size={26} />
                              <div className="comment-body">
                                <header>
                                  <strong>{comment.author.displayName}</strong>
                                  <span className="muted">{formatRelative(comment.createdAtUtc)}</span>
                                  <a
                                    href={`?comment=${comment.id}`}
                                    data-comment-id={comment.id}
                                    className="comment-id-link"
                                    title="定位到此评论并复制可分享链接"
                                  >
                                    #{comment.id}
                                  </a>
                                  <button
                                    type="button"
                                    className="comment-icon-button"
                                    title="复制此评论链接"
                                    aria-label={`复制评论 ${comment.id} 链接`}
                                    onClick={async () => {
                                      const url = new URL(window.location.href);
                                      url.searchParams.set("comment", String(comment.id));
                                      await copyText(url.toString());
                                    }}
                                  >
                                    ⧉
                                  </button>
                                  {comment.isPinned ? (
                                    <span className="pinned-badge" title="已置顶">
                                      <PinIcon size={12} filled />
                                      置顶
                                    </span>
                                  ) : null}
                                  {isAdmin ? (
                                    <button
                                      type="button"
                                      className={`comment-icon-button${comment.isPinned ? " active" : ""}`}
                                      title={comment.isPinned ? "取消置顶" : "置顶评论"}
                                      aria-label={
                                        comment.isPinned ? `取消置顶评论 ${comment.id}` : `置顶评论 ${comment.id}`
                                      }
                                      disabled={pinComment.isPending}
                                      onClick={() => pinComment.mutate({ id: comment.id, isPinned: !comment.isPinned })}
                                    >
                                      <PinIcon size={13} filled={Boolean(comment.isPinned)} />
                                    </button>
                                  ) : null}
                                  {comment.author.id !== user?.id ? (
                                    <AgentReadReceipt reads={comment.agentReads} />
                                  ) : null}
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
                                        if (
                                          event.key === "Enter" &&
                                          (event.ctrlKey || event.metaKey) &&
                                          editingBody.trim()
                                        ) {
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
                                    <RichText value={comment.body} commentRefs />
                                    {comment.updatedAtUtc ? <span className="muted comment-edited">已编辑</span> : null}
                                  </>
                                )}
                              </div>
                            </article>
                          ))}
                        </div>

                        {canWrite ? (
                          <>
                            <CommentComposer
                              value={commentBody}
                              issueId={issueId}
                              pending={addComment.isPending}
                              onChange={setCommentBody}
                              onSubmit={() => addComment.mutate()}
                              formRef={commentFormRef}
                            />
                            {/* AP-385: Jira 风格快捷键提示（参考图「专家提示：按 m 添加评论」）。 */}
                            <p className="muted comment-hotkey-hint">
                              专家提示：按 <kbd className="hotkey-kbd">m</kbd> 添加评论
                            </p>
                          </>
                        ) : null}

                        {pagedComments.total > 0 ? (
                          <div className="activity-pagination">
                            <span className="muted">
                              第 {pagedComments.start}–{pagedComments.end} 条 / 共 {pagedComments.total} 条
                            </span>
                            <div className="pagination-actions">
                              <button
                                type="button"
                                className="button ghost small"
                                disabled={pagedComments.page <= 1}
                                onClick={() => setCommentPage((p) => p - 1)}
                              >
                                上一页
                              </button>
                              <span className="muted">
                                第 {pagedComments.page} / {pagedComments.totalPages} 页
                              </span>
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
                                    <option key={size} value={size}>
                                      {size} 条
                                    </option>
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
                                      <span className="history-old">
                                        {renderHistoryValue(item.field, item.oldValue)}
                                      </span>
                                      <span className="history-arrow">→</span>
                                      <span className="history-new">
                                        {renderHistoryValue(item.field, item.newValue)}
                                      </span>
                                    </div>
                                  </div>
                                </li>
                              ))}
                            </ul>
                            {historyResult.total > 0 ? (
                              <div className="activity-pagination">
                                <span className="muted">
                                  第 {historyResult.page} / {historyResult.totalPages} 页 · 共 {historyResult.total} 条
                                </span>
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
                                        <option key={size} value={size}>
                                          {size} 条
                                        </option>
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
                  {/* AP-166: 右侧栏「状态」下拉已移除，状态改为在标题下方直接修改 */}
                  {/* AP-385: 右栏按 Jira 风格分为 人员 / 规划 / 详情 三组。 */}
                  <div className="jira-side-group">
                    <h4 className="jira-side-title">人员</h4>
                    <div className="field">
                      <div className="field-label-row">
                        <span>负责人</span>
                        {canWrite && user && project?.members.some((member) => member.user.id === user.id) ? (
                          <button
                            type="button"
                            className="link-button tiny"
                            disabled={!form || form.assigneeId === user.id || saveIssue.isPending}
                            onClick={() => {
                              // AP-96 打回：分配给我后立即保存完整表单快照；AP-174 起走统一自动保存队列。
                              autoSave({ assigneeId: user.id });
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
                        // AP-174: 选择负责人后立即自动保存。
                        onChange={(event) =>
                          autoSave({ assigneeId: event.target.value === "" ? "" : Number(event.target.value) })
                        }
                      >
                        <option value="">未分配</option>
                        {project?.members.map((member) => (
                          <option key={member.user.id} value={member.user.id}>
                            {member.user.displayName}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="jira-line">
                      <span className="muted">报告人</span>
                      <span className="fact-value">
                        <Avatar user={issue.reporter} size={18} /> {issue.reporter.displayName}
                      </span>
                    </div>
                  </div>

                  <div className="jira-side-group">
                    <h4 className="jira-side-title">规划</h4>
                    <label className="field">
                      <span>迭代</span>
                      <select
                        value={form.sprintId}
                        disabled={!canWrite}
                        onChange={(event) =>
                          autoSave({ sprintId: event.target.value === "" ? "" : Number(event.target.value) })
                        }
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
                      <span>故事点</span>
                      <input
                        type="number"
                        min={0}
                        max={100}
                        value={form.storyPoints}
                        readOnly={!canWrite}
                        onChange={(event) => update("storyPoints", event.target.value)}
                        // AP-174: 故事点编辑完离开输入框即自动保存；非法值（非 0~100）回退到服务端值。
                        onBlur={() => {
                          const raw = form.storyPoints.trim();
                          if (raw !== "" && (!Number.isFinite(Number(raw)) || Number(raw) < 0 || Number(raw) > 100)) {
                            setDraft(null);
                            return;
                          }
                          autoSave();
                        }}
                      />
                    </label>

                    <label className="field">
                      <span>截止日期</span>
                      <input
                        type="date"
                        value={form.dueDate}
                        readOnly={!canWrite}
                        // AP-174: 截止日期选定后立即自动保存。
                        onChange={(event) => autoSave({ dueDate: event.target.value })}
                      />
                    </label>

                    <label className="field field-checkbox">
                      <span>自动执行</span>
                      <span className="checkbox-line">
                        <input
                          type="checkbox"
                          checked={form.autoExecute}
                          disabled={!canWrite}
                          // AP-174: 勾选/取消后立即自动保存。
                          onChange={(event) => autoSave({ autoExecute: event.target.checked })}
                        />
                        <span>自动 merge 代码并部署</span>
                      </span>
                      <small className="muted">关闭时，agent 只把代码留在分支上，不自动合并与部署。</small>
                    </label>
                  </div>

                  <div className="jira-side-group">
                    <h4 className="jira-side-title">详情</h4>
                    <label className="field">
                      <span>类型</span>
                      <select
                        value={form.type}
                        disabled={!canWrite}
                        onChange={(event) => autoSave({ type: event.target.value as IssueType })}
                      >
                        {ISSUE_TYPES.map((type) => (
                          <option key={type} value={type}>
                            {ISSUE_TYPE_LABEL[type]}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="jira-line">
                      <span className="muted">问题编号</span>
                      <span>{issue.key}</span>
                    </div>
                    <div className="jira-line">
                      <span className="muted">所属项目</span>
                      <span>{issue.projectName}</span>
                    </div>
                    <div className="jira-line">
                      <span className="muted">创建于</span>
                      <span>{formatDateTime(issue.createdAtUtc)}</span>
                    </div>
                    <div className="jira-line">
                      <span className="muted">更新于</span>
                      <span>{formatRelative(issue.updatedAtUtc)}</span>
                    </div>
                    {issue.completedAtUtc ? (
                      <div className="jira-line">
                        <span className="muted">完成于</span>
                        <span>{formatDateTime(issue.completedAtUtc)}</span>
                      </div>
                    ) : null}
                  </div>
                </aside>
              </div>

              {formError ? <p className="form-error">{formError}</p> : null}
              {notice ? <p className="form-success">{notice}</p> : null}
              {!canWrite ? <p className="muted">只读成员</p> : null}

              {/* AP-174: 详情页不再有底部「返回 / 保存修改」操作栏，字段编辑完离开焦点即自动保存。 */}
            </div>
          )}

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

          {/* AP-212：编辑弹窗——全部字段可改，迁移项目只在本弹窗提供。 */}
          {editDialogOpen && issue ? (
            <IssueEditDialog
              issue={issue}
              selectableProjects={(projects ?? [])
                .filter((item) => item.myRole !== "Viewer")
                .map((item) => ({ key: item.key, name: item.name }))}
              onClose={() => setEditDialogOpen(false)}
              onSaved={(saved) => {
                setEditDialogOpen(false);
                setDraft(null);
                setNotice("已保存");
                refreshIssue();
                // 迁移项目后 issue key 变化：刷新两个项目的列表并跳到新链接，避免停留在旧地址。
                if (saved.projectKey !== projectKey) {
                  queryClient.invalidateQueries({ queryKey: ["project", saved.projectKey] });
                  queryClient.invalidateQueries({ queryKey: ["projects"] });
                  navigate(issueDetailPath(saved.key), { replace: true });
                }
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
