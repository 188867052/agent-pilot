import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  return css.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`))?.[0] ?? "";
}

describe("AP-74 首页项目卡片底部贴底", () => {
  it("卡片撑满网格行高且底部统计区自动贴底", () => {
    expect(block("\\.project-card")).toMatch(/height:\s*100%/);
    expect(block("\\.project-card")).toMatch(/min-height:\s*260px/);
    expect(block("\\.project-stats")).toMatch(/margin-top:\s*auto/);
    expect(block("\\.project-description")).toMatch(/min-height:\s*40px/);
  });

  it("AP-248: 项目卡片描述按块级富文本渲染，段落不再强制 inline", () => {
    const paragraphRule = css.match(/\.project-description p\s*\{[^}]*\}/)?.[0] ?? "";
    expect(paragraphRule).not.toMatch(/display:\s*inline/);
    expect(css).toContain(".project-description ul,");
    expect(css).toContain(".project-description strong,");
  });
});
