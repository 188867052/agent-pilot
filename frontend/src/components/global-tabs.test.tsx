import { fireEvent, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GlobalTabs from "./global-tabs";
import { AuthContext } from "../app-context";

function renderTabs() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}>
        <MemoryRouter initialEntries={["/"]}>
          <GlobalTabs />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

beforeEach(() => {
  vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => [] })));
});

describe("AP-104 全局 APP 二级菜单", () => {
  it("设置改为 APP，悬停弹出二级菜单并收纳全部全局链接", () => {
    const { container } = renderTabs();
    expect(container.querySelector(".app-menu-trigger")?.textContent?.trim()).toBe("APP");
    expect(container.querySelector(".app-menu-dropdown")).toBeNull();
    expect(container.querySelector(".global-tabs .global-stats")).not.toBeNull();

    fireEvent.mouseEnter(container.querySelector(".app-menu")!);
    const menu = container.querySelector(".app-menu-dropdown");
    expect(menu).not.toBeNull();
    expect([...menu!.querySelectorAll(".app-menu-item")].map((el) => el.textContent?.trim())).toEqual(["项目", "列表", "仪表盘", "设置"]);
    expect([...menu!.querySelectorAll("a")].map((el) => el.getAttribute("href"))).toEqual(["/", "/issues", "/dashboard", "/settings"]);
    expect(menu!.querySelector(".app-menu-item.active")?.textContent?.trim()).toBe("项目");

    fireEvent.mouseLeave(container.querySelector(".app-menu")!);
    expect(container.querySelector(".app-menu-dropdown")).toBeNull();
  });

  it("点击外部区域或 Escape 收起二级菜单", () => {
    const { container } = renderTabs();
    fireEvent.click(container.querySelector(".app-menu-trigger")!);
    expect(container.querySelector(".app-menu-dropdown")).not.toBeNull();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(container.querySelector(".app-menu-dropdown")).toBeNull();

    fireEvent.mouseEnter(container.querySelector(".app-menu")!);
    expect(container.querySelector(".app-menu-dropdown")).not.toBeNull();
    fireEvent.pointerDown(document.body);
    expect(container.querySelector(".app-menu-dropdown")).toBeNull();
  });
});
