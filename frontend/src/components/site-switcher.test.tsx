import { act, fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SITE_SWITCHER_CLOSE_DELAY_MS, SiteSwitcher } from "./site-switcher";

describe("SiteSwitcher", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, type: "opaque" })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("shows SSO sites after clicking the toggle", async () => {
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByText("Agent Pilot")).toBeInTheDocument();
    expect(screen.queryByText("Jira Lite")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Agent Pilot/ })).toHaveAttribute("title", "返回 Agent Pilot 项目列表");
    expect(screen.getByRole("menuitem", { name: /Agent Pilot/ })).toHaveAttribute("href", "/");
    expect(screen.queryByRole("menuitem", { name: /Jira Lite/ })).not.toBeInTheDocument();
    expect(screen.queryByText("SSO 站点")).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Quant Hub/ })).toHaveAttribute("href", "http://agentpilot.ink:8080");
    expect(screen.getByRole("menuitem", { name: /收支账簿/ })).toHaveAttribute("href", "http://agentpilot.ink:8081");
    expect(screen.getByRole("menuitem", { name: /Folio/ })).toHaveAttribute("href", "http://agentpilot.ink:8085");
    expect(screen.getByRole("menuitem", { name: /Folio/ }).textContent).toContain("个人文档与知识管理");
    expect(screen.queryByRole("menuitem", { name: /QuantFold/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("menuitem", { name: /对账项目/ })).not.toBeInTheDocument();
    await vi.waitFor(() => {
      expect(screen.getByRole("menuitem", { name: /Workspace/ })).toHaveAttribute("href", "http://localhost:8000");
    });
    expect(screen.getByRole("menuitem", { name: /统一身份认证/ })).toHaveAttribute("href", "http://agentpilot.ink:8083");
  });

  it("hover 时自动展开站点下拉，移出后延迟收起（JIRA-56 / AP-100）", () => {
    vi.useFakeTimers();
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    const root = document.querySelector(".site-switcher") as HTMLElement;
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    fireEvent.mouseEnter(root);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Agent Pilot/ })).toHaveAttribute("href", "/");
    fireEvent.mouseLeave(root);
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseEnter(root);
    act(() => vi.advanceTimersByTime(SITE_SWITCHER_CLOSE_DELAY_MS + 50));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    fireEvent.mouseLeave(root);
    act(() => vi.advanceTimersByTime(SITE_SWITCHER_CLOSE_DELAY_MS + 50));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("AP-76: 撤回探测，Workspace 入口默认显示", () => {
    vi.stubGlobal("fetch", vi.fn(async () => {
      throw new Error("Connection refused");
    }));
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Workspace/ })).toHaveAttribute("href", "http://localhost:8000");
    expect(screen.getByRole("menuitem", { name: /Quant Hub/ })).toBeInTheDocument();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("closes the menu on Escape", () => {
    render(
      <MemoryRouter>
        <SiteSwitcher />
      </MemoryRouter>
    );

    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));
    expect(screen.getByRole("menu")).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
