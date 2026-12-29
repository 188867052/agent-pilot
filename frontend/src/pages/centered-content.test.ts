import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf-8");

describe("AP-293 快捷链接下线后主体内容由 page-shell 自身水平居中", () => {
  it("page-shell 全宽 + 最大宽度 + 自动左右边距居中", () => {
    const index = css.indexOf(".page-shell {");
    expect(index).toBeGreaterThanOrEqual(0);
    const rule = css.slice(css.indexOf("{", index) + 1, css.indexOf("}", index));
    expect(rule).toMatch(/width:\s*100%/);
    expect(rule).toMatch(/max-width:\s*1560px/);
    expect(rule).toMatch(/margin:\s*0 auto/);
  });

  it("快捷链接相关样式类已全部移除", () => {
    expect(css).not.toContain("app-with-quick-links");
    expect(css).not.toContain("quick-links-sidebar");
    expect(css).not.toContain("quick-links-item");
  });
});
