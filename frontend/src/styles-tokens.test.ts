import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "styles.css"), "utf-8");

/** AP-302：前端设计令牌统一（间距/字号/语义色、主色硬编码替换、深色映射、断点补齐）。 */
describe("AP-302 styles.css 设计令牌", () => {
  it(":root 定义间距/字号/语义色令牌，并保留原有主色与圆角变量", () => {
    for (const token of ["--space-1", "--space-4", "--font-xs", "--font-lg", "--primary", "--primary-dark", "--primary-soft", "--radius", "--danger-soft", "--focus-ring"]) {
      expect(css).toContain(`${token}:`);
    }
  });

  it("主色与基础语义色不再以硬编码十六进制出现（令牌定义行除外）", () => {
    const body = css.split("\n").filter((line) => !/^\s*--[a-z0-9-]+:\s*#[0-9a-fA-F]{3,8};/.test(line)).join("\n");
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
    expect(css).toContain(".filter-bar:not(.is-open) .filter-bar-body");
    expect(css).toMatch(/\.filter-bar \.multi-select\s*\{[^}]*min-width:\s*0/);
    expect(css).toContain(".filter-chip");
    expect(css).toContain(".filter-collapse-toggle");
  });
});
