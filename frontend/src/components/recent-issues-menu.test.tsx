import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import RecentIssuesMenu from "./recent-issues-menu";
import { clearRecentIssues, recordRecentIssue } from "../lib/recent-issues";

describe("RecentIssuesMenu", () => {
  beforeEach(() => {
    clearRecentIssues();
  });

  it("AP-153 追评: 悬停展开最近访问下拉列表、去重并可清空", () => {
    recordRecentIssue("AP-151", "全局设置下加上 API 日志列表");
    recordRecentIssue("AP-153", "页面上方显示最近访问的issue");
    recordRecentIssue("AP-151", "全局设置下加上 API 日志列表");

    render(<MemoryRouter><RecentIssuesMenu /></MemoryRouter>);
    const trigger = screen.getByRole("button", { name: "最近访问" });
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
});
