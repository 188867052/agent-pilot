import { authStorage } from "../api";
import { isProjectIssueKey } from "./project-keys";

// 附件下载链接：图片以附件 id 存入 HTML，渲染时再拼上当前登录令牌。
const ATTACHMENT_URL = /\/api\/attachments\/(\d+)\/download(?:\?[^"'\s<>]*)?/g;
const ALLOWED_TAGS = new Set([
  "P",
  "BR",
  "STRONG",
  "B",
  "EM",
  "I",
  "U",
  "S",
  "H1",
  "H2",
  "H3",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "CODE",
  "A",
  "IMG",
  "HR",
  // AP-321 返工：与后端 RichTextSanitizer 白名单保持一致，保留服务端生成的表格结构。
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TH",
  "TD",
]);
// 裸链接只匹配 URL 合法字符，遇到中文/全角标点立即停止，避免把后面的说明文字吞进 href。
const LINK_PATTERN = /(https?:\/\/[A-Za-z0-9\-._~:/?#@!$&'*+,;=%()[\]]+)|\b([A-Z][A-Z0-9_]*-\d+)\b/g;
const TRAILING_PUNCTUATION = /[.,;:!?)\]}，。；！？、）】》]+$/;

export function escapeHtml(value: string): string {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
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

/** 轻量行内 markdown：只做加粗与行内代码，输入必须是已转义文本。 */
function inlineMarkdown(escaped: string): string {
  return escaped.replace(/\*\*([^*\n]+)\*\*/g, "<strong>$1</strong>").replace(/`([^`\n]+)`/g, "<code>$1</code>");
}

function linkifyText(
  text: string,
  projectKeys?: ReadonlySet<string> | readonly string[],
  allowMarkdown = false,
): string {
  const plain = (chunk: string) => {
    const escaped = escapeHtml(chunk);
    return allowMarkdown ? inlineMarkdown(escaped) : escaped;
  };
  let result = "";
  let last = 0;
  for (const match of text.matchAll(LINK_PATTERN)) {
    const index = match.index ?? 0;
    result += plain(text.slice(last, index));
    const bareUrl = match[1];
    const issueKey = match[2];
    if (bareUrl) {
      const url = bareUrl.replace(TRAILING_PUNCTUATION, "");
      const tail = bareUrl.slice(url.length);
      result += `<a href="${escapeHtml(url)}">${escapeHtml(url)}</a>${plain(tail)}`;
    } else if (issueKey && isProjectIssueKey(issueKey, projectKeys)) {
      // AP-136: 仅真实项目标识才链接到 issue 详情，UTF-8 等文本保持原样。
      // AP-216: 自动识别的 issue key 使用短链 /issues/AP-207。
      result += `<a href="/issues/${issueKey}">${issueKey}</a>`;
    } else if (issueKey) {
      result += plain(issueKey);
    }
    last = index + match[0].length;
  }
  result += plain(text.slice(last));
  return result;
}

function normalizeWhitespace(html: string): string {
  // TipTap 的空段落是 <p></p>，统一成空串，避免保存无意义的 HTML。
  return /^<p>\s*<\/p>$/i.test(html.trim()) ? "" : html;
}

const BULLET_LINE = /^\s*[-*]\s+(.+)$/;
const NUMBERED_LINE = /^\s*\d+[.)]\s+(.+)$/;

// AP-188: 只认真正成形的标签。要求属性名为 ASCII，避免把「a<b 且 c>d」这类中文正文误判为 HTML。
const HTML_TAG_PATTERN =
  /<\/?([a-z][a-z0-9]*)\b(?:\s+[a-z-][a-z0-9-]*(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s"'`=<>]+))?)*\s*\/?>/gi;
const STRUCTURE_TAGS = new Set([
  "P",
  "BR",
  "UL",
  "OL",
  "LI",
  "BLOCKQUOTE",
  "PRE",
  "CODE",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "IMG",
  "HR",
  "DIV",
  "TABLE",
  "THEAD",
  "TBODY",
  "TR",
  "TD",
  "TH",
]);

/** 判断正文是否真是富文本 HTML；纯文本里的裸尖括号（如 a<b）不应被当作标签解析。 */
function looksLikeHtmlMarkup(raw: string): boolean {
  for (const match of raw.matchAll(HTML_TAG_PATTERN)) {
    const tag = (match[1] ?? "").toUpperCase();
    if (!tag) continue;
    if (STRUCTURE_TAGS.has(tag)) return true;
    // 非结构性标签（strong/a/em 等）只有在真实成对出现时才认定为富文本。
    const isClosing = match[0].startsWith("</");
    const hasPair = isClosing
      ? new RegExp(`<${tag.toLowerCase()}(?:\\s[^>]*)?>`, "i").test(raw)
      : new RegExp(`</${tag.toLowerCase()}>`, "i").test(raw);
    if (hasPair) return true;
  }
  return false;
}

/**
 * AP-188：把没有块级标签包裹的“散文本”整理成结构化块。
 *
 * Agent 通过 MCP 写入的 comment 是带真实换行的纯文本（如三行收尾格式），或纯文本里夹了
 * 一个 `<img>` 证据图；这两种情况落进 DOMParser 后都会变成 body 下的匿名文本节点，
 * 既拿不到 `.comment-body p { white-space: pre-wrap }`，`- ` 也不会变成列表，
 * 最终整段塌成一行。这里按行重建 `<p>` / `<ul>` / `<ol>`，保留换行与列表语义。
 */
function normalizeLooseText(doc: Document, projectKeys?: ReadonlySet<string> | readonly string[]): void {
  const isBreak = (node: ChildNode) => node.nodeType === Node.ELEMENT_NODE && (node as Element).tagName === "BR";
  const isLoose = (node: ChildNode) =>
    (node.nodeType === Node.TEXT_NODE && (node.textContent ?? "").trim() !== "") || isBreak(node);

  const children = Array.from(doc.body.childNodes);
  let index = 0;
  while (index < children.length) {
    if (!isLoose(children[index])) {
      index += 1;
      continue;
    }
    // 收集连续的散文本 / <br>，当成一段行文本处理。
    const group: ChildNode[] = [];
    while (index < children.length && isLoose(children[index])) {
      group.push(children[index]);
      index += 1;
    }
    const lines = group
      .map((item) => (isBreak(item) ? "\n" : (item.textContent ?? "")))
      .join("")
      .replace(/\r\n?/g, "\n")
      .split("\n");

    const blocks: Element[] = [];
    let paragraph: string[] = [];
    let list: { ordered: boolean; items: string[] } | null = null;

    const flushParagraph = () => {
      if (!paragraph.length) return;
      const p = doc.createElement("p");
      p.innerHTML = paragraph.map((line) => (line.trim() ? linkifyText(line, projectKeys, true) : "")).join("<br>");
      blocks.push(p);
      paragraph = [];
    };
    const flushList = () => {
      if (!list) return;
      const ul = doc.createElement(list.ordered ? "ol" : "ul");
      for (const item of list.items) {
        const li = doc.createElement("li");
        li.innerHTML = linkifyText(item, projectKeys, true);
        ul.appendChild(li);
      }
      blocks.push(ul);
      list = null;
    };

    for (const line of lines) {
      if (!line.trim()) {
        flushParagraph();
        flushList();
        continue;
      }
      const bullet = line.match(BULLET_LINE);
      const numbered = line.match(NUMBERED_LINE);
      if (bullet || numbered) {
        flushParagraph();
        const ordered = Boolean(numbered);
        const content = (numbered ?? bullet)![1].trim();
        if (list && list.ordered === ordered) list.items.push(content);
        else {
          flushList();
          list = { ordered, items: [content] };
        }
        continue;
      }
      flushList();
      paragraph.push(line);
    }
    flushParagraph();
    flushList();

    const anchor = group[0];
    for (const block of blocks) anchor.parentNode?.insertBefore(block, anchor);
    for (const item of group) item.parentNode?.removeChild(item);
  }
}

// AP-322：评论正文里提到的裸数据库评论 ID（如「管理员评论 2871」「#2871」「comment 2871」）转为可点击跳转链接。
const COMMENT_REF_PATTERN = /(?:管理员评论|评论|\bcomment)\s*#?(\d{1,9})\b|#(\d{1,9})\b/gi;

/** 对已清洗的 HTML 文本节点做评论 ID 链接化，不改动标签与属性，避免引入 XSS。 */
function linkifyCommentRefs(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  while (walker.nextNode()) nodes.push(walker.currentNode as Text);
  for (const node of nodes) {
    const parent = node.parentElement;
    if (!parent || ["A", "PRE", "CODE", "SCRIPT", "STYLE"].includes(parent.tagName)) continue;
    const raw = node.textContent ?? "";
    COMMENT_REF_PATTERN.lastIndex = 0;
    if (!COMMENT_REF_PATTERN.test(raw)) continue;
    COMMENT_REF_PATTERN.lastIndex = 0;
    const fragment = doc.createDocumentFragment();
    let last = 0;
    for (const match of raw.matchAll(COMMENT_REF_PATTERN)) {
      const index = match.index ?? 0;
      const id = match[1] ?? match[2];
      fragment.appendChild(doc.createTextNode(raw.slice(last, index)));
      const anchor = doc.createElement("a");
      anchor.setAttribute("href", `?comment=${id}`);
      anchor.setAttribute("class", "comment-ref");
      anchor.setAttribute("data-comment-id", id);
      anchor.textContent = match[0];
      fragment.appendChild(anchor);
      last = index + match[0].length;
    }
    fragment.appendChild(doc.createTextNode(raw.slice(last)));
    node.replaceWith(fragment);
  }
  return doc.body.innerHTML;
}

/** 把存储内容转成安全的展示 HTML（含 token 注入、链接化、标签白名单）。 */
export function renderRichText(
  value: string | null | undefined,
  projectKeys?: ReadonlySet<string> | readonly string[],
  options?: { commentRefs?: boolean },
): string {
  const raw = value ?? "";
  if (!raw.trim()) return "";

  const source = looksLikeHtmlMarkup(raw) ? withAttachmentTokens(raw) : escapeHtml(raw);
  const doc = new DOMParser().parseFromString(source, "text/html");

  // AP-188: 先把散落的文本行重建为段落/列表，再做链接化，保证换行不丢。
  normalizeLooseText(doc, projectKeys);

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
    // AP-216: 允许新的短链 /issues/AP-207；旧 /p/issues/ 仍放行以兼容已存储的历史富文本。
    if (!/^https?:\/\//i.test(href) && !href.startsWith("/issues/") && !href.startsWith("/p/issues/")) {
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

  const result = normalizeWhitespace(doc.body.innerHTML);
  return options?.commentRefs ? linkifyCommentRefs(result) : result;
}
