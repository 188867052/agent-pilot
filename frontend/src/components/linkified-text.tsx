import type { ReactNode } from "react";
import { issueDetailPath } from "../hooks/use-open-issue";
import { isProjectIssueKey } from "../lib/project-keys";

// 支持 Markdown 链接 [文字](https://...)、裸链接 https://... 与 issue key（如 WORKSPACE-5、JIRA-3）
// 裸链接只匹配 URL 合法字符，遇到中文/全角标点立即停止，避免把后面的说明文字吞进链接。
const LINK_PATTERN = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[A-Za-z0-9\-._~:/?#@!$&'*+,;=%()[\]]+)|\b([A-Z][A-Z0-9_]*-\d+)\b/g;

const TRAILING_PUNCTUATION = /[.,;:!?)\]}，。；！？、）】》]+$/;

function trimTrailingPunctuation(value: string): string {
  return value.replace(TRAILING_PUNCTUATION, "");
}

/** 把评论正文中的链接与真实项目 issue key 渲染成可点击的 <a>，同时保留换行与其余纯文本。 */
export function LinkifiedText({
  text,
  projectKeys
}: {
  text: string;
  projectKeys?: ReadonlySet<string> | readonly string[];
}) {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(LINK_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) nodes.push(text.slice(lastIndex, index));

    const label = match[1];
    const markdownUrl = match[2];
    const bareUrl = match[3];
    const issueKey = match[4];

    if (markdownUrl) {
      nodes.push(
        <a key={index} href={markdownUrl} target="_blank" rel="noopener noreferrer">
          {label}
        </a>
      );
    } else if (bareUrl) {
      const url = trimTrailingPunctuation(bareUrl);
      nodes.push(
        <a key={index} href={url} target="_blank" rel="noopener noreferrer">
          {url}
        </a>
      );
      const tail = bareUrl.slice(url.length);
      if (tail) nodes.push(tail);
    } else if (issueKey && isProjectIssueKey(issueKey, projectKeys)) {
      nodes.push(
        <a key={index} href={issueDetailPath(issueKey)}>
          {issueKey}
        </a>
      );
    } else if (issueKey) {
      nodes.push(issueKey);
    }

    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return <>{nodes}</>;
}
