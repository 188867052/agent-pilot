import { useState } from "react";
import type React from "react";
import { RichTextEditor } from "../../components/rich-text-editor-loader";

/** AP-306：从 IssuePage 抽出的评论输入区（固定在评论列表下方）。 */
interface CommentComposerProps {
  value: string;
  issueId: number;
  pending: boolean;
  onChange: (value: string) => void;
  onSubmit: () => void;
  formRef?: React.RefObject<HTMLDivElement | null>;
}

/**
 * 评论输入区固定在评论列表下方，富文本框铺满评论区；发布按钮始终可见。
 * AP-330：默认为轻量占位条，点击后才挂载并加载富文本编辑器（tiptap 约 420 KB / gzip 133 KB），
 * 避免只读浏览 issue 详情也要下载并初始化整个编辑器；已有评论内容（编辑中）时保持展开。
 */
export function CommentComposer({ value, issueId, pending, onChange, onSubmit, formRef }: CommentComposerProps) {
  const [expanded, setExpanded] = useState(false);
  const editorMounted = expanded || value.trim().length > 0;
  return (
    <div className="comment-form" ref={formRef}>
      {editorMounted ? (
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
      ) : (
        <button
          type="button"
          className="comment-composer-placeholder"
          aria-label="评论编辑器"
          onClick={() => setExpanded(true)}
        >
          写下你的评论，支持粘贴图片、代码块与链接
        </button>
      )}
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
