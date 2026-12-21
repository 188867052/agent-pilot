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
    fireEvent.click(screen.getByRole("button", { name: "切换站点" }));

    expect(screen.getByRole("menu")).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: /QuantFold/ })).toHaveAttribute("href", "http://122.51.32.81:8080");
    expect(screen.getByRole("menuitem", { name: /收支账簿/ })).toHaveAttribute("href", "http://122.51.32.81:8081");
    expect(screen.getByRole("menuitem", { name: /Workspace/ })).toHaveAttribute("href", "http://localhost:8000");
    expect(screen.getByRole("menuitem", { name: /统一身份认证/ })).toHaveAttribute("href", "http://122.51.32.81:8083");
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
