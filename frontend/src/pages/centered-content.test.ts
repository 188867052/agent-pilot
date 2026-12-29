import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf-8");

describe("AP-290 主体内容在屏幕水平居中（快捷链接侧栏存在时左右对称留白）", () => {
  it("page-shell 以对称宽度 + 自动左右外边距居中，不再只让左侧给侧栏", () => {
    const index = css.indexOf(".app-with-quick-links .page-shell {");
    expect(index).toBeGreaterThanOrEqual(0);
    const rule = css.slice(css.indexOf("{", index) + 1, css.indexOf("}", index));
    expect(rule).toMatch(/width:\s*calc\(100% - 480px\)/);
    expect(rule).toMatch(/margin-left:\s*auto/);
    expect(rule).toMatch(/margin-right:\s*auto/);
  });

  it("窄屏对称收缩、隐藏侧栏时恢复全宽", () => {
    expect(css).toMatch(/\.app-with-quick-links \.page-shell \{ width: calc\(100% - 400px\); \}/);
    expect(css).toMatch(/\.app-with-quick-links \.page-shell \{ width: 100%; \}/);
    expect(css).not.toMatch(/\.app-with-quick-links \.page-shell \{ margin-left: 240px/);
  });
});
