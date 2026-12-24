import { authStorage } from "../api";
import { isProjectIssueKey } from "./project-keys";

// 附件下载链接：图片以附件 id 存入 HTML，渲染时再拼上当前登录令牌。
const ATTACHMENT_URL = /\/api\/attachments\/(\d+)\/download(?:\?[^"'\s<>]*)?/g;
const ALLOWED_TAGS = new Set([
  "P", "BR", "STRONG", "B", "EM", "I", "U", "S", "H1", "H2", "H3",
  "UL", "OL", "LI", "BLOCKQUOTE", "PRE", "CODE", "A", "IMG", "HR"
]);
// 裸链接只匹配 URL 合法字符，遇到中文/全角标点立即停止，避免把后面的说明文字吞进 href。
const LINK_PATTERN = /(https?:\/\/[A-Za-z0-9\-._~:/?#@!$&'*+,;=%()[\]]+)|\b([A-Z][A-Z0-9_]*-\d+)\b/g;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}，。；！？、）】》]+$/;

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** 编辑态：给附件图片链接拼上 token，让 <img> 能直接加载。 */
export function withAttachmentTokens(html: string): string {
  const token = authStorage.token();
  if (!token) return html;
  const safe = encodeURIComponent(token);
  return html.replace(ATTACHMENT_URL, (_match, id: string) => `/api/attachments/${id}/download?token=${safe}`);
}

/** 存储态：去掉 token，避免令牌写进数据库。 */
export function stripAttachmentTokens(html: string): string {
  return html.replace(ATTACHMENT_URL, (_match, id: string) => `/api/attachments/${id}/download`);
}

function linkifyText(text: string, projectKeys?: ReadonlySet<string> | readonly string[]): string {
  let result = "";
  let last = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    const index = match.index ?? 0;
    result += escapeHtml(text.slice(last, index));
    const bareUrl = match[1];
    const issueKey = match[2];
    if (bareUrl) {
      const url = bareUrl.replace(TRAILING_PUNCTUATION, "");
      const tail = bareUrl.slice(url.length);
      result += `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>${escapeHtml(tail)}`;
    } else if (issueKey && isProjectIssueKey(issueKey, projectKeys)) {
      // AP-136: 仅真实项目标识才链接到 issue 详情，UTF-8 等文本保持原样。
      result += `<a href="/p/issues/${issueKey}">${issueKey}</a>`;
    } else if (issueKey) {
      result += escapeHtml(issueKey);
    }
    last = index + match[0].length;
  }
  result += escapeHtml(text.slice(last));
  return result;
}

function normalizeWhitespace(html: string): string {
  // TipTap 的空段落是 <p></p>，统一成空串，避免保存无意义的 HTML。
  return /^<p>\s*<\/p>$/i.test(html.trim()) ? "" : html;
}

/** 把存储内容转成安全的展示 HTML（含 token 注入、链接化、标签白名单）。 */
export function renderRichText(
  value: string | null | undefined,
  projectKeys?: ReadonlySet<string> | readonly string[]
): string {
  const raw = value ?? "";
  if (!raw.trim()) return "";

  const looksLikeHtml = /<[a-z][\s\S]*>/i.test(raw);
  const source = looksLikeHtml ? withAttachmentTokens(raw) : `<p>${linkifyText(raw, projectKeys).replace(/\n/g, "<br>")}</p>`;
  const doc = new DOMParser().parseFromString(source, "text/html");

  // 纯文本节点里的 URL / issue key 也转成链接，但跳过已处理的标签内部。
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const textNodes: Text[] = [];
  while (walker.nextNode()) textNodes.push(walker.currentNode as Text);
  for (const node of textNodes) {
    const parent = node.parentElement;
    if (!parent || ["A", "PRE", "CODE", "SCRIPT", "STYLE"].includes(parent.tagName)) continue;
    const original = node.textContent ?? "";
    const linked = linkifyText(original, projectKeys);
    if (linked !== escapeHtml(original)) {
      const holder = doc.createElement("span");
      holder.innerHTML = linked;
      node.replaceWith(...Array.from(holder.childNodes));
    }
  }

  // 白名单清理：去掉危险标签与事件属性，只保留编辑需要的结构。
  const allElements = Array.from(doc.body.querySelectorAll("*"));
  for (const element of allElements) {
    if (!ALLOWED_TAGS.has(element.tagName)) {
      element.replaceWith(...Array.from(element.childNodes));
      continue;
    }
    for (const attribute of Array.from(element.attributes)) {
      const name = attribute.name.toLowerCase();
      const isLink = element.tagName === "A" && name === "href";
      const isImage = element.tagName === "IMG" && ["src", "alt", "data-attachment-id"].includes(name);
      if (!isLink && !isImage) element.removeAttribute(attribute.name);
    }
  }

  doc.querySelectorAll("a").forEach((anchor) => {
    const href = anchor.getAttribute("href") ?? "";
    if (!/^https?:\/\//i.test(href) && !href.startsWith("/p/issues/")) {
      anchor.removeAttribute("href");
      return;
    }
    if (href.startsWith("http")) {
      anchor.setAttribute("target", "_blank");
      anchor.setAttribute("rel", "noopener noreferrer");
    }
  });

  doc.querySelectorAll("img").forEach((image) => {
    const src = image.getAttribute("src") ?? "";
    if (!src.startsWith("/api/attachments/")) image.removeAttribute("src");
    image.setAttribute("loading", "lazy");
  });

  return normalizeWhitespace(doc.body.innerHTML);
}
