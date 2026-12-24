import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return "";
  return css.slice(start, css.indexOf("}", start));
}

describe("JIRA-5 发表评论悬浮按钮固定不动", () => {
  it("按钮使用 position: fixed 固定在视口，不随页面滚动", () => {
    const rule = block(".float-comment-button");
    expect(rule).toContain("position: fixed");
  });

  it("按钮不再依赖 sticky footer（footer 里没有 float-comment-button 规则）", () => {
    const footer = block(".issue-actions");
    expect(footer).not.toContain("float-comment-button");
  });

  it("AP-174: 详情页底部「返回 / 保存修改」操作栏样式已整体移除", () => {
    expect(block(".issue-actions")).toBe("");
  });
});
