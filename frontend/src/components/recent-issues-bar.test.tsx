import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it } from "vitest";
import RecentIssuesBar from "./recent-issues-bar";
import { clearRecentIssues, recordRecentIssue } from "../lib/recent-issues";

describe("RecentIssuesBar", () => {
  beforeEach(() => {
    clearRecentIssues();
  });

  it("AP-153: 记录最近访问的 issue 并在顶部快捷条展示、去重与清空", () => {
    recordRecentIssue("AP-151", "全局设置下加上 API 日志列表");
    recordRecentIssue("AP-153", "页面上方显示最近访问的issue");
    recordRecentIssue("AP-151", "全局设置下加上 API 日志列表");

    render(<MemoryRouter><RecentIssuesBar /></MemoryRouter>);
    const bar = screen.getByRole("region", { name: "最近访问的 issue" }) ?? document.querySelector(".recent-issues-bar")!;
    const links = within(bar as HTMLElement).getAllByRole("link");
    expect(links.map((link) => link.getAttribute("href"))).toEqual(["/p/issues/AP-151", "/p/issues/AP-153"]);
    expect(links[0].textContent).toContain("AP-151");

    fireEvent.click(screen.getByRole("button", { name: "清空最近访问" }));
    expect(document.querySelector(".recent-issues-bar")).toBeNull();
  });
});
