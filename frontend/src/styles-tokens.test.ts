import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "styles.css"), "utf-8");

/** AP-302：前端设计令牌统一（间距/字号/语义色、主色硬编码替换、深色映射、断点补齐）。 */
describe("AP-302 styles.css 设计令牌", () => {
  it(":root 定义间距/字号/语义色令牌，并保留原有主色与圆角变量", () => {
    for (const token of [
      "--space-1",
      "--space-4",
      "--font-xs",
      "--font-lg",
      "--primary",
      "--primary-dark",
      "--primary-soft",
      "--radius",
      "--danger-soft",
      "--focus-ring",
    ]) {
      expect(css).toContain(`${token}:`);
    }
  });

  it("主色与基础语义色不再以硬编码十六进制出现（令牌定义行除外）", () => {
    const body = css
      .split("\n")
      .filter((line) => !/^\s*--[a-z0-9-]+:\s*#[0-9a-fA-F]{3,8};/.test(line))
      .join("\n");
    for (const hex of ["#2563eb", "#1d4ed8", "#dbeafe"]) {
      expect(body.toLowerCase()).not.toContain(hex);
    }
    expect(body).toContain("var(--primary)");
  });

  it("提供 prefers-color-scheme: dark 映射与 1024/768/480 三档断点", () => {
    expect(css).toContain("@media (prefers-color-scheme: dark)");
    expect(css).toContain("@media (max-width: 1024px)");
    expect(css).toContain("@media (max-width: 768px)");
    expect(css).toContain("@media (max-width: 480px)");
  });

  it("筛选区支持窄屏折叠、多选收缩换行与已选条件 chip", () => {
    expect(css).toContain("@media (max-width: 1279px)");
    expect(css).toContain(".global-filter-bar:not(.is-open) .filter-bar-body");
    expect(css).toMatch(/\.global-filter-bar \.multi-select\s*\{[^}]*min-width:\s*0/);
    expect(css).toContain(".filter-chip");
    expect(css).toContain(".filter-collapse-toggle");
  });

  it(":root 语义令牌必须是字面量，禁止自引用 var(--同名)（AP-302 回归）", () => {
    const rootBlock = css.slice(css.indexOf(":root {"), css.indexOf("}", css.indexOf(":root {")));
    const decls = [...rootBlock.matchAll(/(--[a-z0-9-]+)\s*:\s*([^;]+);/g)];
    expect(decls.length).toBeGreaterThan(10);
    for (const [, name, value] of decls) {
      expect(value.toLowerCase(), `${name} 自引用`).not.toContain(`var(${name}`);
    }
    for (const [name, expected] of [
      ["--bg", "#f4f6fb"],
      ["--surface", "#ffffff"],
      ["--primary", "#2563eb"],
      ["--text", "#0f172a"],
    ] as const) {
      expect(decls.find((d) => d[1] === name)?.[2]?.trim()).toBe(expected);
    }
  });

  it("AP-302 新增筛选区布局规则限定在 .global-filter-bar 作用域，不污染其他 .filter-bar 页面", () => {
    expect(css).toContain(".filter-bar.global-filter-bar {");
    expect(css).toContain(".global-filter-bar .filter-bar-body {");
    expect(css).not.toMatch(/\n\.filter-bar \{\s*\n\s*flex-direction: column;/);
  });
});
