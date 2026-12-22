import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";

const issuePage = readFileSync(resolve(process.cwd(), "src/pages/IssuePage.tsx"), "utf-8");
const preview = readFileSync(resolve(process.cwd(), "src/components/image-preview.tsx"), "utf-8");
const styles = readFileSync(resolve(process.cwd(), "src/styles.css"), "utf-8");

describe("JIRA-39 附件图片预览（完整显示/下载）", () => {
  it("缩略图点击打开预览，不再直接 window.open 下载", () => {
    expect(issuePage).toContain("setPreviewAttachment(attachment)");
    expect(issuePage).not.toContain('window.open(withAttachmentTokens(`/api/attachments/${attachment.id}/download`)');
  });

  it("预览组件只保留下载按钮，去掉放大/缩小/重置", () => {
    expect(preview).toContain("下载");
    expect(preview).not.toContain("放大 +");
    expect(preview).not.toContain("缩小 −");
    expect(preview).not.toContain("重置");
    expect(preview).not.toContain("scale(");
  });

  it("图片按比例完整显示在预览区", () => {
    expect(styles).toContain(".image-preview-stage img");
    expect(styles).toContain("object-fit: contain");
    expect(styles).toContain("max-width: 100%");
    expect(styles).toContain("max-height: 60vh");
  });
});
