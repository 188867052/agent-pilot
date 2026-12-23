import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

describe("JIRA-49 返工：评论头像贴顶对齐", () => {
  it(".comment 使用 flex-start，头像不随评论高度居中", () => {
    const block = css.match(/\.comment\s*\{[^}]*\}/)?.[0] ?? "";
    expect(block).toMatch(/align-items:\s*flex-start/);
  });
});
