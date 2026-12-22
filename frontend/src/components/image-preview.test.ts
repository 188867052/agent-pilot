import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const issuePage = readFileSync(resolve(process.cwd(), "src/pages/IssuePage.tsx"), "utf-8");
const preview = readFileSync(resolve(process.cwd(), "src/components/image-preview.tsx"), "utf-8");

describe("JIRA-39 附件图片预览（放大/缩小/下载）", () => {
  it("缩略图点击打开预览，不再直接 window.open 下载", () => {
    expect(issuePage).toContain("setPreviewAttachment(attachment)");
    expect(issuePage).not.toContain('window.open(withAttachmentTokens(`/api/attachments/${attachment.id}/download`)');
  });

  it("预览组件提供放大、缩小、下载按钮", () => {
    expect(preview).toContain("放大 +");
    expect(preview).toContain("缩小 −");
    expect(preview).toContain("下载");
    expect(preview).toContain("scale(");
  });
});
