import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { type Editor, EditorContent, useEditor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { apiUpload, authStorage } from "../api";
import { stripAttachmentTokens, withAttachmentTokens } from "../lib/rich-text";
import type { AttachmentDto } from "../lib/types";

export interface RichTextEditorApi {
  insertAttachment: (attachment: AttachmentDto) => void;
  /** 去掉仅用于预览的 blob: 图片，得到可直接保存的描述 HTML。 */
  getCleanHtml: () => string;
  hasPendingImages: () => boolean;
  /** 问题创建后上传暂存的图片，并把描述里的 blob: 链接替换为真实附件地址。 */
  flushPendingImages: (issueId: number) => Promise<string>;
}

interface RichTextEditorProps {
  value: string;
  /** 新建问题时尚无 issueId：粘贴的图片先本地暂存，创建问题后自动上传为附件。 */
  issueId?: number | null;
  onChange: (html: string) => void;
  onAttachmentUploaded?: () => void;
  /** 暴露给附件区与新建问题弹窗。 */
  onReady?: (api: RichTextEditorApi) => void;
  placeholder?: string;
  /** 无障碍名称，描述与评论编辑器分别标注。 */
  ariaLabel?: string;
  /** AP-70 / AP-91: 编辑器底部右侧操作区（如「保存」）。 */
  actions?: ReactNode;
  /** AP-72: 只读视图（如非管理员查看项目描述）。 */
  readOnly?: boolean;
  /** AP-72: 无附件目标时禁用图片上传与粘贴。 */
  disableImages?: boolean;
}

/** 让粘贴/上传的图片以附件 id 存入 HTML，而不是把 token 或 base64 写进描述。 */
const AttachmentImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      attachmentId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-attachment-id"),
        renderHTML: (attributes) => (attributes.attachmentId ? { "data-attachment-id": attributes.attachmentId } : {}),
      },
    };
  },
});

/** 以附件 id 插入图片节点，编辑态 src 带 token 以便即时预览。 */
function insertAttachmentImage(editor: Editor, attachment: AttachmentDto) {
  const token = authStorage.token();
  const src = `/api/attachments/${attachment.id}/download${token ? `?token=${encodeURIComponent(token)}` : ""}`;
  editor
    .chain()
    .focus()
    .insertContent({
      type: "image",
      attrs: { src, alt: attachment.fileName, attachmentId: attachment.id },
    })
    .run();
}

function ToolButton({
  label,
  title,
  active,
  disabled,
  onClick,
}: {
  label: string;
  title: string;
  active?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      title={title}
      className={`rich-tool${active ? " active" : ""}`}
      disabled={disabled}
      onMouseDown={(event) => event.preventDefault()}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

export function RichTextEditor({
  value,
  issueId,
  onChange,
  onAttachmentUploaded,
  onReady,
  placeholder = "补充背景、验收标准或复现步骤；可直接粘贴截图",
  ariaLabel = "描述编辑器",
  actions,
  readOnly = false,
  disableImages = false,
}: RichTextEditorProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  // JIRA-50: 新建问题尚无 issueId 时，先把粘贴/选择的图片暂存为本地 blob 预览。
  const pendingRef = useRef<Array<{ url: string; file: File }>>([]);

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: {}, heading: { levels: [2, 3] }, link: false }),
      AttachmentImage.configure({ inline: false, allowBase64: false }),
      Link.configure({
        openOnClick: false,
        autolink: true,
        HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" },
      }),
      Placeholder.configure({ placeholder }),
    ],
    content: withAttachmentTokens(value),
    editorProps: { attributes: { class: "rich-content", "aria-label": ariaLabel } },
    onUpdate: ({ editor: current }) => onChangeRef.current(stripAttachmentTokens(current.getHTML())),
  });

  // 服务端内容刷新时同步编辑器（避免覆盖用户正在输入的内容）。
  useEffect(() => {
    if (!editor || editor.isDestroyed || editor.isFocused) return;
    const incoming = withAttachmentTokens(value);
    if (editor.getHTML() !== incoming) editor.commands.setContent(incoming, { emitUpdate: false });
  }, [editor, value]);

  const insertAttachment = (attachment: AttachmentDto) => {
    if (!editor || !attachment.contentType.startsWith("image/")) return;
    insertAttachmentImage(editor, attachment);
  };

  const getCleanHtml = () =>
    stripAttachmentTokens(editor?.getHTML() ?? "").replace(/<img\b[^>]*\bsrc="blob:[^"]*"[^>]*>/gi, "");

  const hasPendingImages = () => pendingRef.current.length > 0;

  const flushPendingImages = async (targetIssueId: number) => {
    let html = stripAttachmentTokens(editor?.getHTML() ?? "");
    const pending = pendingRef.current;
    pendingRef.current = [];
    for (const { url, file } of pending) {
      const data = new FormData();
      data.append("file", file);
      const attachment = await apiUpload<AttachmentDto>(`/issues/${targetIssueId}/attachments`, data);
      html = html.replaceAll(url, `/api/attachments/${attachment.id}/download`);
      URL.revokeObjectURL(url);
    }
    if (editor && !editor.isDestroyed) editor.commands.setContent(withAttachmentTokens(html), { emitUpdate: false });
    return html;
  };

  useEffect(() => {
    if (editor && onReady) onReady({ insertAttachment, getCleanHtml, hasPendingImages, flushPendingImages });
    // 只在编辑器实例变化时注册一次，避免回调变化导致重复注册。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const uploadImage = async (file: File) => {
    if (!file.type.startsWith("image/")) return;
    if (!editor) return;
    if (issueId == null) {
      const url = URL.createObjectURL(file);
      pendingRef.current.push({ url, file });
      setError("");
      editor
        .chain()
        .focus()
        .insertContent({ type: "image", attrs: { src: url, alt: file.name } })
        .run();
      return;
    }
    setUploading(true);
    setError("");
    try {
      const data = new FormData();
      data.append("file", file);
      const attachment = await apiUpload<AttachmentDto>(`/issues/${issueId}/attachments`, data);
      // src 存为相对路径，渲染时再拼 token；编辑器内临时拼 token 以便即时预览。
      insertAttachmentImage(editor, attachment);
      onAttachmentUploaded?.();
    } catch (uploadError) {
      setError((uploadError as Error).message || "图片上传失败");
    } finally {
      setUploading(false);
    }
  };

  const handlePaste = (event: React.ClipboardEvent<HTMLDivElement>) => {
    if (disableImages || readOnly) return;
    const files = Array.from(event.clipboardData?.items ?? [])
      .filter((item) => item.kind === "file" && item.type.startsWith("image/"))
      .map((item) => item.getAsFile())
      .filter((file): file is File => Boolean(file));
    if (files.length === 0) return;
    event.preventDefault();
    files.forEach(uploadImage);
  };

  const setLink = () => {
    if (!editor) return;
    const previous = editor.getAttributes("link").href as string | undefined;
    const url = window.prompt("输入链接地址（留空取消链接）", previous ?? "https://");
    if (url === null) return;
    if (!url.trim()) {
      editor.chain().focus().extendMarkRange("link").unsetLink().run();
      return;
    }
    editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
  };

  return (
    <div className="rich-editor" onPaste={handlePaste}>
      {!readOnly ? (
        <div className="rich-toolbar">
          <ToolButton
            label="B"
            title="加粗"
            active={editor?.isActive("bold")}
            onClick={() => editor?.chain().focus().toggleBold().run()}
          />
          <ToolButton
            label="I"
            title="斜体"
            active={editor?.isActive("italic")}
            onClick={() => editor?.chain().focus().toggleItalic().run()}
          />
          <ToolButton
            label="H2"
            title="标题"
            active={editor?.isActive("heading", { level: 2 })}
            onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
          />
          <ToolButton
            label="• 列表"
            title="无序列表"
            active={editor?.isActive("bulletList")}
            onClick={() => editor?.chain().focus().toggleBulletList().run()}
          />
          <ToolButton
            label="<> 代码"
            title="代码块"
            active={editor?.isActive("codeBlock")}
            onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
          />
          <ToolButton label="🔗 链接" title="插入链接" active={editor?.isActive("link")} onClick={setLink} />
          {!disableImages ? (
            <label className={`rich-tool${uploading ? " disabled" : ""}`} title="上传图片">
              {uploading ? "上传中…" : "🖼 图片"}
              <input
                type="file"
                accept="image/*"
                hidden
                disabled={uploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) uploadImage(file);
                  event.target.value = "";
                }}
              />
            </label>
          ) : null}
          <span className="spacer" />
          <ToolButton
            label="撤销"
            title="撤销"
            disabled={!editor?.can().undo()}
            onClick={() => editor?.chain().focus().undo().run()}
          />
          <ToolButton
            label="重做"
            title="重做"
            disabled={!editor?.can().redo()}
            onClick={() => editor?.chain().focus().redo().run()}
          />
        </div>
      ) : null}
      <EditorContent editor={editor} />
      {error ? <p className="form-error">{error}</p> : null}
      <div className="rich-footer">
        <p className="muted rich-hint">可直接粘贴截图，图片会作为附件保存；支持代码块、链接与列表。</p>
        {actions ? <div className="rich-actions">{actions}</div> : null}
      </div>
    </div>
  );
}
