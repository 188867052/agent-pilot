import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ProjectsPage from "./ProjectsPage";
import { AuthContext } from "../app-context";

function renderProjects() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <MemoryRouter initialEntries={["/"]}>
          <ProjectsPage />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

describe("ProjectsPage 项目卡片", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/api/projects")) {
        return {
          ok: true,
          status: 200,
          json: async () => [{
            id: 5, key: "JIRA", name: "Jira", description: "问题跟踪看板",
            issueCount: 10, openIssueCount: 2, memberCount: 2, myRole: "Admin", lead: null
          }]
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("显示恢复的 project key，不再重复显示项目名", async () => {
    renderProjects();
    expect(await screen.findByText("JIRA")).toBeInTheDocument();
    expect(screen.queryByText("Jira")).not.toBeInTheDocument();
    expect(screen.getByText("问题跟踪看板")).toBeInTheDocument();
  });
});
