import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  const start = css.indexOf(selector);
  if (start < 0) return "";
  return css.slice(start, css.indexOf("}", start));
}

describe("Backlog 筛选栏一排布局", () => {
  it("筛选栏强制不换行，所有控件保持一排", () => {
    const rule = block(".backlog-filters");
    expect(rule).toContain("flex-wrap: nowrap");
    expect(rule).not.toContain("flex-wrap: wrap");
  });

  it("搜索框定宽不伸展，避免挤掉后续控件", () => {
    const rule = block(".backlog-filters .filter-search");
    expect(rule).toContain("flex: 0 0 160px");
    expect(rule).not.toContain("flex: 1");
  });

  it("下拉与多选按内容宽度排列", () => {
    expect(block(".backlog-filters select")).toContain("flex: 0 0 auto");
    expect(block(".backlog-filters .multi-select")).toContain("flex: 0 0 auto");
  });
});
