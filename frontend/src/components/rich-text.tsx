import { renderRichText } from "../lib/rich-text";

/** 只读展示富文本描述；图片链接按当前登录令牌动态注入。 */
export function RichText({ value }: { value: string | null | undefined }) {
  const html = renderRichText(value);
  if (!html) return <p className="muted">暂无描述</p>;
  return <div className="rich-content" dangerouslySetInnerHTML={{ __html: html }} />;
}
