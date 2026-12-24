import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import RecentIssuesMenu from "./recent-issues-menu";
import {
  DEFAULT_RECENT_LIMIT,
  clearRecentIssues,
  recordRecentIssue,
  saveRecentLimit
} from "../lib/recent-issues";

describe("RecentIssuesMenu", () => {
  beforeEach(() => {
    saveRecentLimit(DEFAULT_RECENT_LIMIT);
    clearRecentIssues();
  });

  it("AP-153 追评: 悬停展开最近访问下拉列表、去重并可清空", () => {
    recordRecentIssue("AP-151", "全局设置下加上 API 日志列表");
    recordRecentIssue("AP-153", "页面上方显示最近访问的issue");
    recordRecentIssue("AP-151", "全局设置下加上 API 日志列表");

    render(<MemoryRouter><RecentIssuesMenu /></MemoryRouter>);
    const trigger = screen.getByRole("button", { name: "最近访问" });
    // AP-173: 触发按钮复用 .tab 样式，与顶部其它导航按钮完全一致。
    expect(trigger).toHaveClass("tab");
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.mouseEnter(trigger.parentElement!);
    const menu = screen.getByRole("menu", { name: "最近访问的 issue 列表" });
    const links = within(menu).getAllByRole("menuitem");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/p/issues/AP-151", "/p/issues/AP-153"]);
    expect(links[0].textContent).toContain("AP-151");

    fireEvent.mouseLeave(trigger.parentElement!);
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.mouseEnter(trigger.parentElement!);
    fireEvent.click(screen.getByRole("button", { name: "清空最近访问" }));
    expect(screen.getByText("暂无最近访问的 issue")).toBeTruthy();
  });

  it("AP-160: 最近访问默认最多显示 5 条，修改配置条数后立即按新条数展示", () => {
    for (let i = 1; i <= 7; i += 1) recordRecentIssue(`AP-${i}`, `标题 ${i}`);

    render(<MemoryRouter><RecentIssuesMenu /></MemoryRouter>);
    fireEvent.mouseEnter(screen.getByRole("button", { name: "最近访问" }).parentElement!);
    let links = within(screen.getByRole("menu", { name: "最近访问的 issue 列表" })).getAllByRole("menuitem");
    expect(links).toHaveLength(5);
    expect(links[0].getAttribute("href")).toBe("/p/issues/AP-7");
    expect(links[4].getAttribute("href")).toBe("/p/issues/AP-3");

    act(() => {
      saveRecentLimit(2);
    });
    links = within(screen.getByRole("menu", { name: "最近访问的 issue 列表" })).getAllByRole("menuitem");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/p/issues/AP-7", "/p/issues/AP-6"]);

    act(() => {
      saveRecentLimit(DEFAULT_RECENT_LIMIT);
    });
    expect(within(screen.getByRole("menu", { name: "最近访问的 issue 列表" })).getAllByRole("menuitem")).toHaveLength(5);
  });
});
