import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  const index = css.indexOf(`${selector} {`);
  if (index < 0) return "";
  return css.slice(css.indexOf("{", index) + 1, css.indexOf("}", index));
}

describe("AP-363 看板状态栏翻页箭头居中（AP-366 合并误删的样式回归防护）", () => {
  it("翻页箭头条水平居中，不再贴列右缘", () => {
    const pagination = block(".board-column-pagination");
    expect(pagination).toContain("display: flex");
    expect(pagination).toMatch(/justify-content:\s*center/);
    expect(pagination).not.toMatch(/justify-content:\s*flex-end/);
  });

  it("箭头按钮样式存在：圆形、固定尺寸、禁用态可见", () => {
    const arrow = block(".board-column-arrow");
    expect(arrow).toContain("display: inline-flex");
    expect(arrow).toMatch(/width:\s*30px/);
    expect(arrow).toMatch(/height:\s*30px/);
    expect(arrow).toMatch(/border-radius:\s*999px/);
    expect(css).toMatch(/\.board-column-arrow:disabled\s*\{[^}]*cursor:\s*not-allowed/);
  });

  it("组件仍渲染 board-column-arrow 类名，样式与结构保持匹配", () => {
    for (const page of ["src/pages/BoardPage.tsx", "src/pages/GlobalBoardPage.tsx"]) {
      const tsx = readFileSync(resolve(process.cwd(), page), "utf-8");
      expect(tsx).toContain('className="board-column-pagination"');
      expect(tsx).toContain('className="board-column-arrow"');
    }
  });
});
