import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { DEFAULT_NAV_VISIBILITY } from "../lib/nav-visibility";
import NavigationSettingsPage from "./NavigationSettingsPage";

vi.mock("../components/site-switcher", () => ({ SiteSwitcher: () => <div>站点切换</div> }));
vi.mock("../components/global-tabs", () => ({ default: () => <nav>全局导航</nav> }));
vi.mock("../components/user-badge", () => ({ default: () => <div>用户</div> }));
vi.mock("../components/scroll-controls", () => ({ default: () => <div /> }));

beforeEach(() => window.localStorage.clear());

describe("NavigationSettingsPage (AP-117)", () => {
  it("可勾选显示/隐藏链接并保存生效", () => {
    render(
      <AuthContext.Provider value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() } as any}>
        <MemoryRouter>
          <NavigationSettingsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );
    expect(screen.getByRole("heading", { name: "导航设置" })).toBeInTheDocument();
    const checkbox = screen.getByRole("checkbox", { name: "全局导航链接：显示仪表盘" });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
    expect(screen.getByRole("status")).toHaveTextContent("已保存并立即生效");
    expect(JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}")["global:dashboard"]).toBe(false);
  });

  it("AP-180: 全局导航链接支持设置「最近访问」显示或隐藏", () => {
    render(
      <AuthContext.Provider value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() } as any}>
        <MemoryRouter>
          <NavigationSettingsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    );
    expect(DEFAULT_NAV_VISIBILITY["global:recent"]).toBe(true);
    const checkbox = screen.getByRole("checkbox", { name: "全局导航链接：显示最近访问" });
    expect(checkbox).toBeChecked();
    fireEvent.click(checkbox);
    fireEvent.click(screen.getByRole("button", { name: "保存设置" }));
    expect(JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}")["global:recent"]).toBe(false);
  });
});
