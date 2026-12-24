/** issue 标题前缀工具。数据层只存纯标题，KEY-NUMBER 前缀由界面默认展示、不可编辑；复制时拼回完整标题。 */

/**
 * 去掉标题开头残留的「KEY-NUMBER 」前缀。
 * 幂等：没有前缀时原样返回；部署了去前缀 seed 后数据通常已是纯标题，这里做防御性兼容。
 */
export function stripTitlePrefix(title: string, issueKey: string): string {
  const prefix = `${issueKey} `;
  return title.startsWith(prefix) ? title.slice(prefix.length) : title;
}

/** 拼出带 KEY-NUMBER 前缀的完整标题，用于复制。 */
export function fullTitle(title: string, issueKey: string): string {
  return `${issueKey} ${stripTitlePrefix(title, issueKey)}`;
}

/** AP-145: 复制问题时标题默认追加「 - Copy」后缀；空标题保持为空，已带后缀时不重复追加。 */
export function copyTitle(title: string): string {
  if (!title) return "";
  return title.endsWith(" - Copy") ? title : `${title} - Copy`;
}
