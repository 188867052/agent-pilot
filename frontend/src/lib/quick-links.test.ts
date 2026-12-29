import { beforeEach, describe, expect, it } from "vitest";
import {
  DEFAULT_QUICK_LINKS,
  getQuickLinks,
  normalizeQuickLinkUrl,
  normalizeQuickLinks,
  saveQuickLinks
} from "./quick-links";
import { __resetUiSettingsForTests } from "./ui-settings";

describe("AP-288 左侧快捷链接配置", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetUiSettingsForTests();
  });

  it("未提供配置时使用默认链接并支持自定义顺序持久化", () => {
    expect(getQuickLinks()).toEqual(DEFAULT_QUICK_LINKS);
    const reordered = [
      { id: "docs", label: "文档", url: "https://example.com/docs" },
      { id: "board", label: "看板", url: "/board" }
    ];
    saveQuickLinks(reordered);
    expect(getQuickLinks()).toEqual(reordered);
    expect(JSON.parse(localStorage.getItem("jl:quick-links") || "[]")).toEqual(reordered);
  });

  it("过滤危险地址与空名称，且保留顺序", () => {
    expect(normalizeQuickLinkUrl("javascript:alert(1)")).toBe("");
    expect(normalizeQuickLinkUrl("//evil.com")).toBe("");
    expect(normalizeQuickLinkUrl("/issues?status=Todo")).toBe("/issues?status=Todo");
    expect(normalizeQuickLinks([
      { label: "安全", url: "https://example.com" },
      { label: "危险", url: "javascript:alert(1)" },
      { label: "", url: "/board" }
    ])).toEqual([{ id: "1", label: "安全", url: "https://example.com" }]);
  });
});
