import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const createDialog = readFileSync(resolve(process.cwd(), "src/components/issue-create-dialog.tsx"), "utf-8");
const editor = readFileSync(resolve(process.cwd(), "src/components/rich-text-editor.tsx"), "utf-8");

describe("JIRA-40 新建问题描述框改为富文本", () => {
  it("新建对话框使用 RichTextEditor 而非 textarea", () => {
    expect(createDialog).toContain("<RichTextEditor");
    expect(createDialog).not.toContain("<textarea");
  });

  it("编辑器 issueId 可选，无 issueId 时提示先创建问题", () => {
    expect(editor).toContain("issueId?: number | null");
    expect(editor).toContain("请先创建问题，再粘贴图片上传为附件");
  });
});
