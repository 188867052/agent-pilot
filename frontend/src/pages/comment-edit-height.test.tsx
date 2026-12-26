import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const css = readFileSync(resolve(__dirname, "../styles.css"), "utf-8");
const issuePage = readFileSync(resolve(__dirname, "IssuePage.tsx"), "utf-8");

describe("AP-239 评论编辑态的编辑区保留最小高度与内边距", () => {
  it("JIRA-38 只读规则仍在，但编辑态有更高优先级的覆盖规则", () => {
    expect(css).toMatch(/\.comment-body\s+\.rich-content\s*\{[^}]*min-height:\s*0/);
    const rule = css.match(/\.comment-body\s+\.comment-edit\s+\.rich-content[^{]*\{([^}]*)\}/);
    expect(rule).not.toBeNull();
    expect(rule![1]).toMatch(/min-height:\s*160px/);
    expect(rule![1]).toMatch(/padding:\s*12px 14px/);
  });

  it("评论编辑态用 .comment-edit 包裹富文本编辑器（与新建评论框一致的高度）", () => {
    const editBlock = issuePage.slice(issuePage.indexOf('className="comment-edit"'));
    expect(editBlock.length).toBeGreaterThan(0);
    expect(editBlock.slice(0, 1600)).toContain("<RichTextEditor");
  });
});
