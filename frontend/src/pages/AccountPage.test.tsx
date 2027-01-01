import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import AccountPage from "./AccountPage";

const agent = { id: 9, email: "agent@sso.com", displayName: "Agent", avatarColor: "#2563eb" };

function renderAccount() {
  const updateUser = vi.fn();
  const queryClient = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          isAuthenticated: true,
          accountEmail: agent.email,
          user: agent,
          signIn: vi.fn(),
          signOut: vi.fn(),
          updateUser,
        }}
      >
        <MemoryRouter>
          <AccountPage />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
  return updateUser;
}

describe("AccountPage AP-275", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (String(url).endsWith("/auth/me") && options?.method === "PATCH") {
          const body = JSON.parse(String(options.body));
          return { ok: true, status: 200, json: async () => ({ ...agent, ...body }) };
        }
        return { ok: true, status: 200, json: async () => [] };
      }),
    );
  });

  it("邮箱只读，可修改显示名称和头像颜色并同步全局用户", async () => {
    const updateUser = renderAccount();
    const email = screen.getByLabelText("邮箱");
    expect(email).toHaveAttribute("readonly");
    expect(email).toHaveValue(agent.email);
    fireEvent.change(screen.getByLabelText("显示名称"), { target: { value: "Work Buddy" } });
    fireEvent.click(screen.getByRole("button", { name: "选择头像颜色 #059669" }));
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    expect(await screen.findByRole("status")).toHaveTextContent("账号信息已保存");
    await waitFor(() =>
      expect(updateUser).toHaveBeenCalledWith({ ...agent, displayName: "Work Buddy", avatarColor: "#059669" }),
    );
    const patch = vi.mocked(fetch).mock.calls.find((call) => (call[1] as RequestInit | undefined)?.method === "PATCH");
    expect(JSON.parse(String(patch?.[1]?.body))).toEqual({ displayName: "Work Buddy", avatarColor: "#059669" });
  });
});
