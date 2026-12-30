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
 * AP-329：按管理员要求默认挂载完整富文本编辑器，不再先显示轻量占位条。
 */
export function CommentComposer({ value, issueId, pending, onChange, onSubmit, formRef }: CommentComposerProps) {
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
