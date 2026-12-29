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

describe("AP-291 视图导航在所有页面显示、紧邻状态统计左侧、整组屏幕居中", () => {
  it("顶栏中部分组绝对定位在屏幕水平/垂直中心", () => {
    const rule = blockAfter(".app-header-center {");
    expect(rule).toMatch(/position:\s*absolute/);
    expect(rule).toMatch(/left:\s*50%/);
    expect(rule).toMatch(/top:\s*50%/);
    expect(rule).toMatch(/transform:\s*translate\(-50%,\s*-50%\)/);
    expect(rule).toMatch(/display:\s*flex/);
    expect(rule).toMatch(/gap:\s*10px/);
  });

  it("分组内的视图导航恢复自然顺序（从左到右），状态统计回到普通文档流紧邻其右", () => {
    const tabs = blockAfter(".app-header-center > .project-tabs {");
    expect(tabs).toMatch(/flex-direction:\s*row;/);
    expect(tabs).toMatch(/order:\s*0;/);
    const stats = blockAfter(".app-header .app-header-center .global-stats {");
    expect(stats).toMatch(/position:\s*static/);
    expect(stats).toMatch(/transform:\s*none/);
    expect(stats).toMatch(/margin:\s*0/);
  });

  it("窄屏下分组回到文档流并居中换行", () => {
    expect(css).toMatch(/\.app-header-center \{[^}]*position:\s*static;[^}]*justify-content:\s*center;/s);
  });
});
