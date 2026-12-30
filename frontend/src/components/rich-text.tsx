import { renderRichText } from "../lib/rich-text";
import { useProjectKeys } from "../lib/project-keys";

/** 只读展示富文本描述；图片链接按当前登录令牌动态注入，issue key 仅按真实项目标识链接。 */
export function RichText({
  value,
  commentRefs = false
}: {
  value: string | null | undefined;
  commentRefs?: boolean;
}) {
  const projectKeys = useProjectKeys();
  const html = renderRichText(value, projectKeys, { commentRefs });
  if (!html) return <p className="muted">暂无描述</p>;
  return <div className="rich-content" dangerouslySetInnerHTML={{ __html: html }} />;
}
