import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const issuePage = readFileSync(resolve(process.cwd(), "src/pages/IssuePage.tsx"), "utf-8");
const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function cssBlock(selector: string): string {
  const start = styles.indexOf(`${selector} {`);
  if (start < 0) return "";
  return styles.slice(start, styles.indexOf("}", start));
}

describe("JIRA-39 附件区紧凑网格（一排多个）", () => {
  it("去掉插入描述功能", () => {
    expect(issuePage).not.toContain("插入描述");
    expect(issuePage).not.toContain("insertAttachmentRef");
  });

  it("附件列表用网格布局，一行显示多个附件", () => {
    const block = cssBlock(".attachment-list");
    expect(block).toContain("display: grid");
    expect(block).toContain("grid-template-columns: repeat(auto-fill");
  });

  it("缩略图铺满卡片，附件信息单行省略更紧凑", () => {
    expect(cssBlock(".attachment-thumb")).toContain("width: 100%");
    expect(styles).toContain(".attachment-meta .link-button");
    expect(styles).toContain("text-overflow: ellipsis");
  });
});
