import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { avatarColorFor } from "../lib/avatar-color";
import { Avatar } from "./avatar";

describe("JIRA-49 用户徽章 tooltip", () => {
  it("悬停提示同时包含显示名与邮箱", () => {
    render(
      <Avatar
        user={{ displayName: "Agent", email: "agent@sso.com", avatarColor: "#2563eb" }}
        size={26}
      />
    );
    const host = screen.getByLabelText("Agent · agent@sso.com");
    const tooltip = screen.getByRole("tooltip");
    expect(tooltip).toHaveTextContent("Agent");
    expect(tooltip).toHaveTextContent("agent@sso.com");
    expect(host).toContainElement(tooltip);
  });

  it("可附带角色信息，未分配时显示未分配提示", () => {
    const { rerender } = render(
      <Avatar
        user={{ displayName: "Admin", email: "admin@sso.com", avatarColor: "#2563eb" }}
        role="管理员"
      />
    );
    expect(screen.getByLabelText("Admin · admin@sso.com · 管理员")).toBeInTheDocument();
    expect(screen.getByRole("tooltip")).toHaveTextContent("管理员");

    rerender(<Avatar user={null} />);
    expect(screen.getByLabelText("未分配")).toBeInTheDocument();
    expect(screen.getByRole("tooltip")).toHaveTextContent("未分配");
  });

  it("JIRA-49 返工：头像颜色为空时仍有底色；AP-123 起按邮箱取色，无邮箱才兜底蓝色", () => {
    const { rerender } = render(<Avatar user={{ displayName: "Admin", email: "admin@sso.com", avatarColor: "" }} />);
    const avatar = document.querySelector(".avatar") as HTMLElement;
    expect(avatar).toHaveTextContent("AD");
    // 有邮箱时颜色由邮箱推导（HSL），不再是后端统一的 #2563eb。
    const probe = document.createElement("span");
    probe.style.background = avatarColorFor({ email: "admin@sso.com" });
    expect(avatar.style.background).toBe(probe.style.background);

    rerender(<Avatar user={{ displayName: "无名", avatarColor: "" }} />);
    const fallback = document.querySelector(".avatar") as HTMLElement;
    expect(fallback.style.background).toBe("rgb(37, 99, 235)");
  });
});
