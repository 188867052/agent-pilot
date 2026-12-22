import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import MembersPage from "./MembersPage";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";

const admin = { id: 1, email: "admin@sso.com", displayName: "Admin", avatarColor: "#2563eb" };
const agent = { id: 2, email: "agent@sso.com", displayName: "Agent", avatarColor: "#2563eb" };
const other = { id: 3, email: "other@jira.local", displayName: "陈晓", avatarColor: "#2563eb" };

function renderMembers() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "admin@sso.com", user: admin, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/p/JIRA/members"]}>
            <Routes>
              <Route path="/p/:projectKey/members" element={<MembersPage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

describe("MembersPage 只保留 SSO 账号", () => {
  beforeEach(() => {
    // /users 接口即使仍返回其他用户，页面也不应展示其候选或快速添加按钮。
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/projects/JIRA/members")) {
        return {
          ok: true, status: 200,
          json: async () => [
            { user: admin, role: "Admin", joinedAtUtc: "2026-12-01T00:00:00Z" },
            { user: agent, role: "Admin", joinedAtUtc: "2026-12-01T00:00:00Z" }
          ]
        };
      }
      if (url.includes("/users")) {
        return { ok: true, status: 200, json: async () => [admin, agent, other] };
      }
      if (url.endsWith("/projects/JIRA") || url.includes("/projects/JIRA?")) {
        return { ok: true, status: 200, json: async () => ({ key: "JIRA", name: "Jira", myRole: "Admin", columns: [], members: [], lead: null }) };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("邮箱添加不再列出其他用户候选，也没有快速添加区", async () => {
    renderMembers();
    expect(await screen.findByText("通过邮箱添加成员")).toBeInTheDocument();
    expect(document.querySelector("#known-users")).toBeNull();
    expect(document.querySelector(".quick-add")).toBeNull();
    expect(screen.queryByText(/快速添加/)).toBeNull();
    expect(screen.queryByText("陈晓")).toBeNull();
  });
});
