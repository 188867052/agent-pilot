import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

describe("评论分隔线样式", () => {
  it("相邻评论之间用横线分隔", () => {
    expect(css).toContain(".comment-list .comment:not(:last-child)");
    const start = css.indexOf(".comment-list .comment:not(:last-child)");
    const block = css.slice(start, css.indexOf("}", start));
    expect(block).toContain("border-bottom");
  });
});
