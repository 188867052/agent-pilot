import { useEffect, useRef, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Image from "@tiptap/extension-image";
import Link from "@tiptap/extension-link";
import Placeholder from "@tiptap/extension-placeholder";
import { apiUpload } from "../api";
import type { AttachmentDto } from "../lib/types";
import { authStorage } from "../api";
import { stripAttachmentTokens, withAttachmentTokens } from "../lib/rich-text";

interface RichTextEditorProps {
  value: string;
  /** 新建问题时尚无 issueId，图片粘贴上传不可用，但文本富格式可用。 */
  issueId?: number | null;
  onChange: (html: string) => void;
  onAttachmentUploaded?: () => void;
  /** 暴露给附件区，用于把已有图片插入描述。 */
  onReady?: (api: { insertAttachment: (attachment: AttachmentDto) => void }) => void;
  placeholder?: string;
  /** 无障碍名称，描述与评论编辑器分别标注。 */
  ariaLabel?: string;
}

/** 让粘贴/上传的图片以附件 id 存入 HTML，而不是把 token 或 base64 写进描述。 */
const AttachmentImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      attachmentId: {
        default: null,
        parseHTML: (element) => element.getAttribute("data-attachment-id"),
        renderHTML: (attributes) =>
          attributes.attachmentId ? { "data-attachment-id": attributes.attachmentId } : {}
      }
    };
  }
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
      attrs: { src, alt: attachment.fileName, attachmentId: attachment.id }
    })
    .run();
}

function ToolButton({
  label,
  title,
  active,
  disabled,
  onClick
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
  ariaLabel = "描述编辑器"
}: RichTextEditorProps) {
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState("");
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({ codeBlock: {}, heading: { levels: [2, 3] }, link: false }),
      AttachmentImage.configure({ inline: false, allowBase64: false }),
      Link.configure({ openOnClick: false, autolink: true, HTMLAttributes: { target: "_blank", rel: "noopener noreferrer" } }),
      Placeholder.configure({ placeholder })
    ],
    content: withAttachmentTokens(value),
    editorProps: { attributes: { class: "rich-content", "aria-label": ariaLabel } },
    onUpdate: ({ editor: current }) => onChangeRef.current(stripAttachmentTokens(current.getHTML()))
  });

  // 服务端内容刷新时同步编辑器（避免覆盖用户正在输入的内容）。
  useEffect(() => {
    if (!editor || editor.isFocused) return;
    const incoming = withAttachmentTokens(value);
    if (editor.getHTML() !== incoming) editor.commands.setContent(incoming, { emitUpdate: false });
  }, [editor, value]);

  const insertAttachment = (attachment: AttachmentDto) => {
    if (!editor || !attachment.contentType.startsWith("image/")) return;
    insertAttachmentImage(editor, attachment);
  };

  useEffect(() => {
    if (editor && onReady) onReady({ insertAttachment });
    // 只在编辑器实例变化时注册一次，避免回调变化导致重复注册。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editor]);

  const uploadImage = async (file: File) => {
    if (!file.type.startsWith("image/")) return;
    if (!editor) return;
    if (issueId == null) {
      setError("请先创建问题，再粘贴图片上传为附件");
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
      <div className="rich-toolbar">
        <ToolButton label="B" title="加粗" active={editor?.isActive("bold")} onClick={() => editor?.chain().focus().toggleBold().run()} />
        <ToolButton label="I" title="斜体" active={editor?.isActive("italic")} onClick={() => editor?.chain().focus().toggleItalic().run()} />
        <ToolButton label="H2" title="标题" active={editor?.isActive("heading", { level: 2 })} onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()} />
        <ToolButton label="• 列表" title="无序列表" active={editor?.isActive("bulletList")} onClick={() => editor?.chain().focus().toggleBulletList().run()} />
        <ToolButton label="<> 代码" title="代码块" active={editor?.isActive("codeBlock")} onClick={() => editor?.chain().focus().toggleCodeBlock().run()} />
        <ToolButton label="🔗 链接" title="插入链接" active={editor?.isActive("link")} onClick={setLink} />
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
        <span className="spacer" />
        <ToolButton label="撤销" title="撤销" disabled={!editor?.can().undo()} onClick={() => editor?.chain().focus().undo().run()} />
        <ToolButton label="重做" title="重做" disabled={!editor?.can().redo()} onClick={() => editor?.chain().focus().redo().run()} />
      </div>
      <EditorContent editor={editor} />
      {error ? <p className="form-error">{error}</p> : null}
      <p className="muted rich-hint">可直接粘贴截图，图片会作为附件保存；支持代码块、链接与列表。</p>
    </div>
  );
}
