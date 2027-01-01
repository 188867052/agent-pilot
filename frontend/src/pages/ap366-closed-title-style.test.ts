import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

describe("AP-366 样式回归", () => {
  it("全局列表已关闭标题删除线优先级高于 .all-issues-table a", () => {
    const baseIndex = css.indexOf(".all-issues-table a {");
    const closedIndex = css.indexOf(".all-issues-table a.closed-issue-title {");
    expect(baseIndex).toBeGreaterThan(-1);
    expect(closedIndex).toBeGreaterThan(baseIndex);
    const rule = css.slice(closedIndex, css.indexOf("}", closedIndex));
    expect(rule).toContain("text-decoration: line-through");
  });

  it("添加相关工单弹窗将关联类型与搜索控件放在同一行", () => {
    const row = css.indexOf(".related-controls-row {");
    expect(row).toBeGreaterThan(-1);
    const rule = css.slice(row, css.indexOf("}", row));
    expect(rule).toContain("display: flex");
    expect(rule).toContain("flex-wrap: nowrap");
  });
});
