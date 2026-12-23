import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import UserBadge from "./user-badge";

describe("UserBadge", () => {
  it("用户资料未加载时也显示邮箱与退出按钮", () => {
    const onSignOut = vi.fn();
    render(<UserBadge user={null} accountEmail="agent@sso.com" onSignOut={onSignOut} />);
    expect(screen.getByText("agent@sso.com")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "退出" }));
    expect(onSignOut).toHaveBeenCalledOnce();
  });

  it("资料加载后优先显示友好名", () => {
    render(
      <UserBadge
        user={{ id: 9, email: "agent@sso.com", displayName: "Agent", avatarColor: "#2563eb" }}
        accountEmail="agent@sso.com"
        onSignOut={vi.fn()}
      />
    );
    expect(screen.getAllByText("Agent").length).toBeGreaterThan(0);
    expect(screen.getByRole("tooltip")).toHaveTextContent("agent@sso.com");
  });
});
