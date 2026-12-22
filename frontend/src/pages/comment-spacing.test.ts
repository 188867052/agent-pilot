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

  it("描述框富文本仍保留 min-height", () => {
    const rule = block(".rich-content");
    expect(rule).toContain("min-height: 160px");
  });
});
