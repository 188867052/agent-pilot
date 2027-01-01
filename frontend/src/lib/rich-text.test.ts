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
      '<img src="/api/attachments/12/download" data-attachment-id="12">',
    );
  });

  it("纯文本描述里的链接和 issue key 可点击", () => {
    const html = renderRichText("见 https://example.com 与 WORKSPACE-5。");
    expect(html).toContain('href="https://example.com"');
    expect(html).toContain('href="/issues/WORKSPACE-5"');
    expect(html).toContain('target="_blank"');
  });

  it("富文本 HTML 文本节点里的 issue key 可点击", () => {
    const html = renderRichText("<p>关联 JIRA-3 与 WORKSPACE-5，详见文档。</p>");
    expect(html).toContain('href="/issues/JIRA-3"');
    expect(html).toContain('href="/issues/WORKSPACE-5"');
  });

  it("富文本 URL 后紧跟中文或全角标点时不把后文吞进链接", () => {
    const html = renderRichText(
      "<p>看板分页实测截图（http://agentpilot.ink/p/JIRA/board）：分页信息已移到列头状态名后。</p>",
    );
    expect(html).toContain('href="http://agentpilot.ink/p/JIRA/board"');
    expect(html).not.toContain("board）：分页信息已移到列头状态名后。</a>");
    expect(html).toContain("）：分页信息已移到列头状态名后。");
  });

  it("富文本图片自动注入 token 并清理危险属性", () => {
    const html = renderRichText(
      '<p onclick="alert(1)"><img src="/api/attachments/9/download" data-attachment-id="9" onerror="bad()"></p><script>evil()</script>',
    );
    expect(html).toContain("/api/attachments/9/download?token=test-token");
    expect(html).not.toContain("onclick");
    expect(html).not.toContain("onerror");
    expect(html).not.toContain("<script");
  });

  it("AP-136: UTF-8 等非项目标识不会被误链接成 issue", () => {
    const html = renderRichText("AP-130 补充 UTF-8 编码规则，PR #200 已合并。");
    expect(html).toContain('href="/issues/AP-130"');
    expect(html).not.toContain('href="/issues/UTF-8"');
    expect(html).toContain("UTF-8 编码规则");
    expect(html).not.toContain('href="/issues/PR-200"');
  });

  it("过滤非附件来源的图片", () => {
    const html = renderRichText('<p><img src="https://evil.example/x.png"></p>');
    expect(html).not.toContain("evil.example");
  });

  it("AP-188: 纯文本多行保留换行，不再塌成一段", () => {
    const html = renderRichText("第一行说明\n第二行说明\n\n第四行单独成段");
    expect(html).toContain("<br>");
    expect(html.match(/<p>/g)).toHaveLength(2);
  });

  it("AP-188: 三行收尾格式渲染为列表项", () => {
    const html = renderRichText(
      "- PR：https://github.com/188867052/agent-pilot/pull/299 （状态 Merged）\n" +
        "- 部署：2026-12-24 23:40 发布至 http://agentpilot.ink\n" +
        "- 线上校验：三行已分行展示",
    );
    expect(html).toContain("<ul>");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain('href="https://github.com/188867052/agent-pilot/pull/299"');
  });

  it("AP-188: 纯文本夹带证据图时三行仍然分行", () => {
    const html = renderRichText(
      '- PR：见 https://github.com/188867052/agent-pilot/pull/299\n- 部署：已完成\n- 线上校验：见下图\n<img src="/api/attachments/744/download">',
    );
    expect(html).toContain("<ul>");
    expect(html.match(/<li>/g)).toHaveLength(3);
    expect(html).toContain("/api/attachments/744/download?token=test-token");
  });

  it("AP-188: 有序列表与加粗标记生效，HTML 富文本不受影响", () => {
    const html = renderRichText("**需求**：评论换行\n1. 建分支\n2. 开 PR");
    expect(html).toContain("<strong>需求</strong>");
    expect(html).toContain("<ol>");
    expect(html.match(/<li>/g)).toHaveLength(2);
    const rich = renderRichText("<p>已有 <strong>富文本</strong> 中的 **星号** 保持原样。</p>");
    expect(rich).toContain("**星号**");
  });

  it("AP-188: 纯文本里的尖括号不会被当作 HTML 解析", () => {
    const html = renderRichText("数组长度 a<b 且 c>d\n第二行");
    expect(html).toContain("a&lt;b");
    expect(html).toContain("<br>");
  });

  it("AP-322: 评论正文里的裸评论 ID 转为可点击跳转链接", () => {
    const html = renderRichText("管理员评论 2871 退回，另见 #2880 与 comment 1234。", undefined, { commentRefs: true });
    expect(html).toContain('<a href="?comment=2871" class="comment-ref" data-comment-id="2871">管理员评论 2871</a>');
    expect(html).toContain('data-comment-id="2880"');
    expect(html).toContain('data-comment-id="1234"');

    // 未开启 commentRefs 时描述正文仍保持原样。
    const plain = renderRichText("管理员评论 2871 退回");
    expect(plain).not.toContain("comment-ref");
    expect(plain).toContain("2871");

    // 代码块 / 已有链接里的数字不会被重复链接化。
    const guarded = renderRichText('<p><code>#2871</code> <a href="?comment=2871">#2871</a></p>', undefined, {
      commentRefs: true,
    });
    expect(guarded).not.toContain('<a href="?comment=2871" class="comment-ref"');
  });

  it("AP-321: 服务端生成的 HTML 表格在前端渲染白名单中保留", () => {
    const html = renderRichText(
      "<p>报告：</p><table><thead><tr><th>项目</th><th>优化前</th></tr></thead><tbody><tr><td>SP 耗时</td><td>660 ms</td></tr></tbody></table>",
    );
    expect(html).toContain("<table>");
    expect(html).toContain("<th>项目</th>");
    expect(html).toContain("<td>SP 耗时</td>");
  });
});
