import type { ReactNode } from "react";

// 支持 Markdown 链接 [文字](https://...) 与裸链接 https://...
const LINK_PATTERN = /\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/g;

const TRAILING_PUNCTUATION = /[.,;:!?)\]}，。；！？、）】》]+$/;

function trimTrailingPunctuation(value: string): string {
  return value.replace(TRAILING_PUNCTUATION, "");
}

/** 把评论正文中的链接渲染成可点击的 <a>，同时保留换行与其余纯文本。 */
export function LinkifiedText({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let lastIndex = 0;

  for (const match of text.matchAll(LINK_PATTERN)) {
    const index = match.index ?? 0;
    if (index > lastIndex) nodes.push(text.slice(lastIndex, index));

    const label = match[1];
    const markdownUrl = match[2];
    const bareUrl = match[3];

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
    }

    lastIndex = index + match[0].length;
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex));
  return <>{nodes}</>;
}
