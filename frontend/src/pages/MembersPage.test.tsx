import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import { MembersPanel } from "./MembersPage";
import SettingsPage from "./SettingsPage";

const admin = { id: 1, email: "admin@sso.com", displayName: "Admin", avatarColor: "#2563eb" };
const agent = { id: 2, email: "agent@sso.com", displayName: "Agent", avatarColor: "#2563eb" };
const viewer = { id: 3, email: "viewer@sso.com", displayName: "只读用户", avatarColor: "#2563eb" };

function renderMembers(page: "panel" | "settings" = "panel") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "admin@sso.com", user: admin, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/JIRA/settings"]}>
            <Routes>
              <Route
                path="/:projectKey/settings"
                element={page === "settings" ? <SettingsPage /> : <MembersPanel projectKey="JIRA" />}
              />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("MembersPanel AP-275", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/projects/JIRA/members")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { user: admin, role: "Admin", joinedAtUtc: "2026-12-01T00:00:00Z" },
              { user: agent, role: "Member", joinedAtUtc: "2026-12-01T00:00:00Z" },
              { user: viewer, role: "Viewer", joinedAtUtc: "2026-12-01T00:00:00Z" },
            ],
          };
        }
        if (url.endsWith("/projects/JIRA") || url.includes("/projects/JIRA?")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "JIRA", name: "Jira", myRole: "Admin", columns: [], members: [], lead: null }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("按管理员、成员、只读成员分组展示，邮箱添加不列候选", async () => {
    renderMembers();
    expect(await screen.findByText("通过邮箱添加成员")).toBeInTheDocument();
    const groups = document.querySelectorAll(".member-role-group");
    expect(groups).toHaveLength(3);
    expect(within(groups[0] as HTMLElement).getByRole("heading", { name: /管理员/ })).toBeInTheDocument();
    expect(within(groups[1] as HTMLElement).getAllByText("Agent").length).toBeGreaterThan(0);
    expect(within(groups[2] as HTMLElement).getAllByText("只读用户").length).toBeGreaterThan(0);
    expect(document.querySelector("#known-users")).toBeNull();
    expect(document.querySelector(".quick-add")).toBeNull();
    expect(screen.queryByText(/快速添加/)).toBeNull();
  });

  it("项目设置内嵌成员面板并提供 members 锚点", async () => {
    renderMembers("settings");
    expect(await screen.findByRole("heading", { name: "项目设置" })).toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "项目成员" })).toBeInTheDocument();
    expect(document.querySelector("#members .member-role-group")).not.toBeNull();
  });
});
