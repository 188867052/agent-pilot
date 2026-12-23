import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf-8");

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const match = css.match(new RegExp(`${escaped}\\s*\\{([^}]*)\\}`));
  if (!match) throw new Error(`Missing CSS block: ${selector}`);
  return match[1];
}

describe("AP-85 顶部头像 tooltip 不被遮挡", () => {
  it("app-header 内的 tooltip 向下展开并带向上箭头", () => {
    const rule = block(".app-header .avatar-tooltip");
    expect(rule).toMatch(/top:\s*calc\(100%/);
    expect(rule).toMatch(/bottom:\s*auto/);

    const arrow = block(".app-header .avatar-tooltip::after");
    expect(arrow).toMatch(/bottom:\s*100%/);
    expect(arrow).toMatch(/border-bottom-color/);
  });
});
