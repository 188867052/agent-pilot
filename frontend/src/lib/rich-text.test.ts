import { beforeEach, describe, expect, it, vi } from "vitest";
import { authStorage } from "../api";
import { renderRichText, stripAttachmentTokens, withAttachmentTokens } from "./rich-text";

describe("rich-text", () => {
  beforeEach(() => {
    vi.spyOn(authStorage, "token").mockReturnValue("test-token");
  });

  it("注入与移除附件 token", () => {
    const html = '<img src="/api/attachments/12/download" data-attachment-id="12">';
    expect(withAttachmentTokens(html)).toContain("/api/attachments/12/download?token=test-token");
    expect(stripAttachmentTokens(withAttachmentTokens(html))).toBe(
      '<img src="/api/attachments/12/download" data-attachment-id="12">'
    );
  });

  it("纯文本描述里的链接和 issue key 可点击", () => {
    const html = renderRichText("见 https://example.com 与 WORKSPACE-5。");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="/p/issues/WORKSPACE-5"');
    expect(html).toContain("target=\"_blank\"");
  });

  it("富文本 HTML 文本节点里的 issue key 可点击", () => {
    const html = renderRichText("<p>关联 JIRA-3 与 WORKSPACE-5，详见文档。</p>");
    expect(html).toContain('href="/p/issues/JIRA-3"');
    expect(html).toContain('href="/p/issues/WORKSPACE-5"');
  });

  it("富文本图片自动注入 token 并清理危险属性", () => {
    const html = renderRichText(
      '<p onclick="alert(1)"><img src="/api/attachments/9/download" data-attachment-id="9" onerror="bad()"></p><script>evil()</script>'
    );
    expect(html).toContain("/api/attachments/9/download?token=test-token");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script");
  });

  it("过滤非附件来源的图片", () => {
    const html = renderRichText('<p><img src="https://evil.example/x.png"></p>');
    expect(html).not.toContain("evil.example");
  });
});
