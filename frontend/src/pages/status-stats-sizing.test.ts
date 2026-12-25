import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf-8");

/** 取某个选择器片段出现位置的声明块内容（用于跨行的多选择器规则）。 */
function blockAfter(marker: string): string {
  const index = css.indexOf(marker);
  if (index < 0) throw new Error(`Missing CSS selector: ${marker}`);
  const start = css.indexOf("{", index);
  const end = css.indexOf("}", start);
  return css.slice(start + 1, end);
}

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`Missing CSS block: ${selector}`);
  return match[1];
}

describe("AP-146 状态统计与选项卡文字、上下间距加大", () => {
  it("顶部状态统计胶囊放大字号与上下内边距", () => {
    const rule = blockAfter(".app-header .global-stats,");
    expect(rule).toMatch(/padding:\s*9px 18px/);
    expect(rule).toMatch(/font-size:\s*13px/);
  });

  it("状态统计图标随文字放大到 16px", () => {
    const rule = blockAfter(".app-header .global-stats .stat-icon,");
    expect(rule).toMatch(/width:\s*16px/);
    expect(rule).toMatch(/height:\s*16px/);
  });

  it("AP-208: 顶部选项卡全站统一为基准样式（13px / 7px），不再按页面分别覆盖", () => {
    const tab = block(".tab");
    expect(tab).toMatch(/font-size:\s*13px/);
    expect(tab).toMatch(/padding:\s*7px/);

    const tabs = block(".project-tabs");
    expect(tabs).toMatch(/padding:\s*4px/);

    // 菜单栏统一样式：不允许再出现按页面/断点覆盖 .tab 字号或内边距的规则
    expect(css).not.toMatch(/\.app-header\s*>\s*\.project-tabs\s+\.tab\s*\{/);
    expect(css).not.toMatch(/:has\([^)]*\)\s*>\s*\.project-tabs\s+\.tab\s*\{/);
  });

  it("AP-190 项目页状态统计独立居中，导航胶囊内不再内联统计", () => {
    const rule = blockAfter(".app-header > .global-stats {");
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/left:\s*50%/);
    expect(rule).toMatch(/transform:\s*translate\(-50%,\s*-50%\)/);
    expect(css).not.toMatch(/\.app-header \.project-tabs:not\(\.global-tabs\) \.global-stats/);
  });
});
