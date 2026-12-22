import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  return css.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`))?.[0] ?? "";
}

describe("看板布局不出现横向滚动条", () => {
  it(".board 不再使用 overflow-x: auto", () => {
    const board = block("\\.board");
    expect(board).not.toMatch(/overflow-x:\s*auto/);
    expect(board).toMatch(/overflow-x:\s*visible/);
  });

  it("每列共享容器宽度且允许收缩", () => {
    const column = block("\\.board-column");
    expect(column).toMatch(/flex:\s*1 1 0/);
    expect(column).toMatch(/min-width:\s*0/);
  });
});
