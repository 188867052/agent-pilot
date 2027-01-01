import type { ComponentProps } from "react";
import { lazy, Suspense } from "react";

/** AP-330：tiptap 富文本编辑器约 420 KB（gzip 133 KB），通过 React.lazy 按需加载，不进入查看态首屏主路径。 */
const LazyRichTextEditor = lazy(() =>
  import("./rich-text-editor").then((module) => ({ default: module.RichTextEditor })),
);

type RichTextEditorProps = ComponentProps<typeof LazyRichTextEditor>;

export type { RichTextEditorApi } from "./rich-text-editor";

/** 懒加载版 RichTextEditor：props 与 `rich-text-editor.tsx` 中的导出完全一致。 */
export function RichTextEditor(props: RichTextEditorProps) {
  return (
    <Suspense fallback={<div className="rich-editor rich-editor-loading" aria-busy="true" />}>
      <LazyRichTextEditor {...props} />
    </Suspense>
  );
}
