import { fireEvent, render, screen, within } from "@testing-library/react";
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
    // 点击管理改为弹框设置，不再跳设置页。
    expect(screen.getByRole("button", { name: "管理快捷链接" })).toBeTruthy();
    expect(aside.querySelector('a[href="/settings#quick-links"]')).toBeNull();
  });

  it("点击管理弹框可直接设置显示文字与 URL 并即时生效", () => {
    render(<MemoryRouter initialEntries={["/board"]}><QuickLinksSidebar /></MemoryRouter>);
    fireEvent.click(screen.getByRole("button", { name: "管理快捷链接" }));
    const dialog = screen.getByRole("dialog", { name: "快捷链接设置" });
    fireEvent.change(within(dialog).getByLabelText("显示文字 1"), { target: { value: "首页" } });
    fireEvent.change(within(dialog).getByLabelText("URL 1"), { target: { value: "https://example.com/home" } });
    expect(getQuickLinks()[0]).toMatchObject({ label: "首页", url: "https://example.com/home" });
    const aside = screen.getByRole("complementary", { name: "快捷链接" });
    expect(aside.querySelector(".quick-links-label")?.textContent).toBe("首页");
    // 调整顺序与新增链接
    fireEvent.click(within(dialog).getByRole("button", { name: "下移 首页" }));
    expect(getQuickLinks()[1].label).toBe("首页");
    fireEvent.click(within(dialog).getByRole("button", { name: "+ 新增链接" }));
    expect(getQuickLinks()).toHaveLength(DEFAULT_QUICK_LINKS.length + 1);
    // 恢复默认
    fireEvent.click(within(dialog).getByRole("button", { name: "恢复默认" }));
    expect(getQuickLinks().map((link) => link.label)).toEqual(DEFAULT_QUICK_LINKS.map((link) => link.label));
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
