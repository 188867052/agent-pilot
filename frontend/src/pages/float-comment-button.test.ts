import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return "";
  return css.slice(start, css.indexOf("}", start));
}

describe("AP-196 详情页右下角悬浮「发表评论」按钮已移除", () => {
  it("不再存在 .float-comment-button 样式规则", () => {
    expect(block(".float-comment-button")).toBe("");
  });

  it("AP-174: 详情页底部「返回 / 保存修改」操作栏样式仍保持移除状态", () => {
    expect(block(".issue-actions")).toBe("");
  });
});
