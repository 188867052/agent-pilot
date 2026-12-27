import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return "";
  return css.slice(start, css.indexOf("}", start));
}

describe("JIRA-38 评论区不留大片空白", () => {
  it("评论只读富文本不套用描述框的 min-height", () => {
    const rule = block(".comment-body .rich-content");
    expect(rule).toContain("min-height: 0");
  });

  // AP-255: 描述框查看态不再保留 160px 最小高度造成的下方空白，最小高度只留给编辑态。
  it("编辑态富文本仍保留 min-height", () => {
    const rule = block(".rich-editor .rich-content");
    expect(rule).toContain("min-height: 160px");
  });

  it("AP-255: 描述框查看态与全局富文本不再固定 min-height", () => {
    const base = css.slice(css.indexOf("\n.rich-content {"), css.indexOf("\n.rich-content {") + 120);
    expect(base).not.toContain("min-height");
    const view = block(".issue-description-view .rich-content");
    expect(view).toContain("min-height: 0");
  });
});
