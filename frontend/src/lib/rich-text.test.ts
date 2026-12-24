import { beforeEach, describe, expect, it, vi } from "vitest";
import { authStorage } from "../api";
import { registerProjectKeys } from "./project-keys";
import { renderRichText, stripAttachmentTokens, withAttachmentTokens } from "./rich-text";

describe("rich-text", () => {
  beforeEach(() => {
    vi.spyOn(authStorage, "token").mockReturnValue("test-token");
    registerProjectKeys(["WORKSPACE", "JIRA", "AP", "PR"]);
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

  it("富文本 URL 后紧跟中文或全角标点时不把后文吞进链接", () => {
    const html = renderRichText(
      "<p>看板分页实测截图（http://122.51.32.81:8082/p/JIRA/board）：分页信息已移到列头状态名后。</p>"
    );
    expect(html).toContain('href="http://122.51.32.81:8082/p/JIRA/board"');
    expect(html).not.toContain("board）：分页信息已移到列头状态名后。</a>");
    expect(html).toContain("）：分页信息已移到列头状态名后。");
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

  it("AP-136: UTF-8 等非项目标识不会被误链接成 issue", () => {
    const html = renderRichText("AP-130 补充 UTF-8 编码规则，PR #200 已合并。");
    expect(html).toContain('href="/p/issues/AP-130"');
    expect(html).not.toContain('href="/p/issues/UTF-8"');
    expect(html).toContain("UTF-8 编码规则");
    expect(html).not.toContain('href="/p/issues/PR-200"');
  });

  it("过滤非附件来源的图片", () => {
    const html = renderRichText('<p><img src="https://evil.example/x.png"></p>');
    expect(html).not.toContain("evil.example");
  });
});
