import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

function block(selector: string): string {
  return css.match(new RegExp(`${selector}\\s*\\{[^}]*\\}`))?.[0] ?? "";
}

describe("JIRA-48 减小上一页下一页上边距", () => {
  it("分页条上边距收紧且仍保持单行不换行", () => {
    const pagination = block("\\.board-pagination");
    expect(pagination).toMatch(/padding:\s*2px\s+9px\s+6px/);
    expect(pagination).not.toMatch(/padding:\s*8px\s+9px/);
    const actions = block("\\.board-pagination-actions");
    expect(actions).toMatch(/flex-wrap:\s*nowrap/);
  });

  it("列头底部留白与分页按钮上下内边距同步收紧", () => {
    expect(block("\\.board-column-header")).toMatch(/padding:\s*10px\s+12px\s+6px/);
    expect(block("\\.board-pagination \\.button\\.small")).toMatch(/padding:\s*1px\s+8px/);
  });
});
