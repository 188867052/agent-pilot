import type { ReactNode } from "react";

function safeUrl(raw: string): string | null {
  const value = raw.trim();
  if (/^https?:\/\//i.test(value) || value.startsWith("/") || value.startsWith("#")) return value;
  return null;
}

/** 行内 Markdown：图片、链接、行内代码、加粗、斜体、删除线，React 自动转义 HTML。 */
function inline(text: string, keyPrefix: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(!?\[[^\]]*\])\(([^)\s]+)(?:\s+"[^"]*")?\)|`([^`]+)`|(\*\*|__)(.+?)\4|~~(.+?)~~|(\*|_)(.+?)\7/g;
  let last = 0;
  let index = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text)) !== null) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const key = `${keyPrefix}-${index++}`;
    if (match[1]) {
      const label = match[1].slice(1, -1);
      const url = safeUrl(match[2]);
      if (!url) {
        nodes.push(label);
      } else if (match[1].startsWith("!")) {
        nodes.push(<img key={key} src={url} alt={label} />);
      } else {
        nodes.push(
          <a key={key} href={url} target="_blank" rel="noopener noreferrer">
            {inline(label, key)}
          </a>,
        );
      }
    } else if (match[3] != null) {
      nodes.push(<code key={key}>{match[3]}</code>);
    } else if (match[5] != null) {
      nodes.push(<strong key={key}>{inline(match[5], key)}</strong>);
    } else if (match[6] != null) {
      nodes.push(<del key={key}>{inline(match[6], key)}</del>);
    } else if (match[8] != null) {
      nodes.push(<em key={key}>{inline(match[8], key)}</em>);
    }
    last = pattern.lastIndex;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

/** 轻量 Markdown 渲染器：支持标题、代码块、列表、引用、分隔线与行内格式，零新依赖。 */
export function MarkdownContent({ markdown }: { markdown: string }) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;

  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      i += 1;
      continue;
    }

    // 围栏代码块
    const fence = /^```(.*)$/.exec(line.trim());
    if (fence) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^```/.test(lines[i].trim())) {
        code.push(lines[i]);
        i += 1;
      }
      i += 1;
      blocks.push(
        <pre key={key++}>
          <code>{code.join("\n")}</code>
        </pre>,
      );
      continue;
    }

    // 标题
    const heading = /^(#{1,6})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length;
      const Tag = `h${level}` as "h1" | "h2" | "h3" | "h4" | "h5" | "h6";
      blocks.push(<Tag key={key++}>{inline(heading[2], `h${key}`)}</Tag>);
      i += 1;
      continue;
    }

    // 分隔线
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
      blocks.push(<hr key={key++} />);
      i += 1;
      continue;
    }

    // 引用
    if (/^>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i])) {
        quote.push(lines[i].replace(/^>\s?/, ""));
        i += 1;
      }
      blocks.push(
        <blockquote key={key++}>
          {quote.map((text, index) => (
            <p key={index}>{inline(text, `q${key}-${index}`)}</p>
          ))}
        </blockquote>,
      );
      continue;
    }

    // 无序列表
    if (/^\s*[-*+]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*[-*+]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ul key={key++}>
          {items.map((text, index) => (
            <li key={index}>{inline(text, `ul${key}-${index}`)}</li>
          ))}
        </ul>,
      );
      continue;
    }

    // 有序列表
    if (/^\s*\d+[.)]\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*\d+[.)]\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*\d+[.)]\s+/, ""));
        i += 1;
      }
      blocks.push(
        <ol key={key++}>
          {items.map((text, index) => (
            <li key={index}>{inline(text, `ol${key}-${index}`)}</li>
          ))}
        </ol>,
      );
      continue;
    }

    // 普通段落（连续非空行合并）
    const paragraph: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^```/.test(lines[i].trim()) &&
      !/^#{1,6}\s/.test(lines[i]) &&
      !/^>\s?/.test(lines[i]) &&
      !/^\s*[-*+]\s+/.test(lines[i]) &&
      !/^\s*\d+[.)]\s+/.test(lines[i])
    ) {
      paragraph.push(lines[i].trim());
      i += 1;
    }
    blocks.push(<p key={key++}>{inline(paragraph.join(" "), `p${key}`)}</p>);
  }

  return <div className="readme-content">{blocks}</div>;
}
