import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import QuickLinksSidebar from "./quick-links-sidebar";
import { DEFAULT_QUICK_LINKS, getQuickLinks, saveQuickLinks } from "../lib/quick-links";
import { __resetUiSettingsForTests } from "../lib/ui-settings";

describe("AP-288 左侧快捷链接区域", () => {
  beforeEach(() => {
    localStorage.clear();
    __resetUiSettingsForTests();
  });

  it("按配置顺序展示链接并支持管理入口", () => {
    render(<MemoryRouter initialEntries={["/issues"]}><QuickLinksSidebar /></MemoryRouter>);
    const aside = screen.getByRole("complementary", { name: "快捷链接" });
    const labels = Array.from(aside.querySelectorAll(".quick-links-label")).map((el) => el.textContent);
    expect(labels).toEqual(DEFAULT_QUICK_LINKS.map((link) => link.label));
    expect(aside.querySelector('a[href="/settings#quick-links"]')).toBeTruthy();
  });

  it("按保存顺序渲染自定义链接与外链", () => {
    saveQuickLinks([
      { id: "a", label: "外部文档", url: "https://example.com/docs" },
      { id: "b", label: "看板", url: "/board" }
    ]);
    render(<MemoryRouter initialEntries={["/board"]}><QuickLinksSidebar /></MemoryRouter>);
    const aside = screen.getByRole("complementary", { name: "快捷链接" });
    const labels = Array.from(aside.querySelectorAll(".quick-links-label")).map((el) => el.textContent);
    expect(labels).toEqual(["外部文档", "看板"]);
    const external = aside.querySelector('a[href="https://example.com/docs"]') as HTMLAnchorElement;
    expect(external.getAttribute("target")).toBe("_blank");
    expect(aside.querySelector('a[href="/board"]')?.classList.contains("active")).toBe(true);
    expect(getQuickLinks()[0].label).toBe("外部文档");
  });
});
