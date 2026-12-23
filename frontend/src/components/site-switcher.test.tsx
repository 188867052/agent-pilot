import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";
import { SiteSwitcher } from "./site-switcher";

describe("SiteSwitcher", () => {
  it("shows SSO sites after clicking the toggle", () => {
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
    expect(screen.getByRole("menuitem", { name: /QuantFold/ })).toHaveAttribute("href", "http://122.51.32.81:8080");
    expect(screen.getByRole("menuitem", { name: /对账项目/ })).toHaveAttribute("href", "http://122.51.32.81:8081");
    expect(screen.queryByRole("menuitem", { name: /收支账簿/ })).not.toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /Workspace/ })).toHaveAttribute("href", "http://localhost:8000");
    expect(screen.getByRole("menuitem", { name: /统一身份认证/ })).toHaveAttribute("href", "http://122.51.32.81:8083");
  });

  it("hover 时自动展开站点下拉，移出后收起（JIRA-56）", () => {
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
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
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
