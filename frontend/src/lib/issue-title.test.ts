import { describe, expect, it } from "vitest";
import { copyTitle, fullTitle, stripTitlePrefix } from "./issue-title";

describe("issue 标题前缀工具", () => {
  it("去掉标题开头残留的 KEY-NUMBER 前缀，且不误伤正文中的编号", () => {
    expect(stripTitlePrefix("WORKSPACE-38 每日备份脚本失败告警", "WORKSPACE-38")).toBe("每日备份脚本失败告警");
    expect(stripTitlePrefix("修复 JIRA-13 的链接", "JIRA-9")).toBe("修复 JIRA-13 的链接");
    expect(stripTitlePrefix("纯标题", "JIRA-9")).toBe("纯标题");
  });

  it("AP-145 复制标题默认追加 - Copy，已带后缀时不重复追加，空标题保持为空", () => {
    expect(copyTitle("设置页面调整")).toBe("设置页面调整 - Copy");
    expect(copyTitle("设置页面调整 - Copy")).toBe("设置页面调整 - Copy");
    expect(copyTitle("")).toBe("");
  });

  it("复制时拼上 KEY-NUMBER 前缀，重复调用不会叠加", () => {
    expect(fullTitle("每日备份脚本失败告警", "WORKSPACE-38")).toBe("WORKSPACE-38 每日备份脚本失败告警");
    expect(fullTitle("WORKSPACE-38 每日备份脚本失败告警", "WORKSPACE-38")).toBe("WORKSPACE-38 每日备份脚本失败告警");
  });
});
