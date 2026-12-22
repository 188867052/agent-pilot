import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BacklogPage from "./BacklogPage";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";

function renderBacklog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/p/JIRA/backlog"]}>
            <Routes>
              <Route path="/p/:projectKey/backlog" element={<BacklogPage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

describe("BacklogPage 快捷链接", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/projects/JIRA/backlog")) return { ok: true, status: 200, json: async () => ({ sprints: [], backlogIssues: [], completedSprints: [] }) };
      if (url.endsWith("/projects/JIRA")) return { ok: true, status: 200, json: async () => ({ key: "JIRA", name: "Jira", myRole: "Admin", columns: [], members: [] }) };
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("提供看板、列表与报表的快捷入口", async () => {
    renderBacklog();
    expect(await screen.findByRole("link", { name: "看板" })).toHaveAttribute("href", "/p/JIRA/board");
    expect(screen.getByRole("link", { name: "问题列表" })).toHaveAttribute("href", "/p/JIRA/list");
    expect(screen.getByRole("link", { name: "报表" })).toHaveAttribute("href", "/p/JIRA/dashboard");
  });
});
