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

  it("JIRA-50 返工：新建问题时粘贴图片先本地暂存，创建后上传为附件", () => {
    expect(editor).toContain("issueId?: number | null");
    expect(editor).not.toContain("请先创建问题，再粘贴图片上传为附件");
    expect(editor).toContain("flushPendingImages");
    expect(editor).toContain("URL.createObjectURL(file)");
    expect(createDialog).toContain("cleanDescription");
    expect(createDialog).toContain("flushPendingImages(created.id)");
  });
});
