import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf-8");

function blockAfter(marker: string): string {
  const index = css.indexOf(marker);
  if (index < 0) throw new Error(`Missing CSS selector: ${marker}`);
  const start = css.indexOf("{", index);
  const end = css.indexOf("}", start);
  return css.slice(start + 1, end);
}

describe("AP-292 快捷链接模块调整样式", () => {
  it("侧栏在左侧区域垂直居中、无背景卡片（背景/边框/阴影去除）", () => {
    const rule = blockAfter("/* AP-292：快捷链接侧栏调整");
    expect(rule).toMatch(/top:\s*calc\(\(100vh \+ var\(--header-height\)\) \/ 2\)/);
    expect(rule).toMatch(/transform:\s*translateY\(-50%\)/);
    expect(rule).toMatch(/background:\s*transparent/);
    expect(rule).toMatch(/border:\s*none/);
    expect(rule).toMatch(/box-shadow:\s*none/);
  });

  it("链接文字不加粗（font-weight 400）", () => {
    expect(css).toMatch(/\.quick-links-item \{ font-weight: 400; \}/);
  });

  it("标题与管理入口不再展示", () => {
    expect(css).toMatch(/\.quick-links-heading,\s*\.quick-links-manage \{ display: none; \}/);
  });
});
