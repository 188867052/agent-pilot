import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import UserBadge from "./user-badge";

function renderBadge(user: Parameters<typeof UserBadge>[0]["user"] = null) {
  const onSignOut = vi.fn();
  render(
    <MemoryRouter>
      <UserBadge user={user} accountEmail="agent@sso.com" onSignOut={onSignOut} />
    </MemoryRouter>,
  );
  return onSignOut;
}

describe("UserBadge AP-275", () => {
  it("AP-295: 右上角显示当前登录用户名称；设置和退出仍收进菜单", () => {
    const onSignOut = renderBadge();
    // 资料未加载完成时用登录邮箱占位展示。
    expect(document.querySelector(".current-user-name")?.textContent).toBe("agent@sso.com");
    expect(screen.queryByRole("button", { name: "退出" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "打开菜单" }));
    const menu = screen.getByRole("menu", { name: "主菜单" });
    expect(menu.querySelectorAll("a[role=menuitem] svg, button[role=menuitem] svg")).toHaveLength(3);
    expect(screen.getByRole("menuitem", { name: "设置" })).toHaveAttribute("href", "/settings");
    expect(screen.getByRole("menuitem", { name: "我的账号" })).toHaveAttribute("href", "/account");
    // AP-287：「设置」排在「我的账号」下面
    const labels = [...menu.querySelectorAll("[role=menuitem]")].map((item) => item.textContent?.trim());
    expect(labels).toEqual(["我的账号", "设置", "退出"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "退出" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("资料加载后右上角显示显示名（如「管理员」），Escape 可关闭菜单", () => {
    renderBadge({ id: 9, email: "agent@sso.com", displayName: "管理员", avatarColor: "#2563eb" });
    expect(document.querySelector(".current-user-name")?.textContent).toBe("管理员");
    expect(screen.getByRole("tooltip")).toHaveTextContent("agent@sso.com");
    fireEvent.click(screen.getByRole("button", { name: "打开菜单" }));
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "主菜单" })).toBeNull();
  });
});
