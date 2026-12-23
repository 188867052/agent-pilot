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
            issueCount: 10, openIssueCount: 2, todoCount: 1, inProgressCount: 1, doneCount: 3, closeCount: 5,
            memberCount: 2, myRole: "Admin", lead: null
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
    expect(screen.getByText("TODO")).toBeInTheDocument();
    expect(screen.getByText("In Progress")).toBeInTheDocument();
    expect(screen.getByText("Done")).toBeInTheDocument();
  });

  it("JIRA-51 返工：项目卡片统计行去掉 X 问题，Done 与 Close 分开统计并附 icon", async () => {
    const { container } = renderProjects();
    await screen.findByText("JIRA");
    const stats = container.querySelector(".project-stats")?.textContent ?? "";
    expect(stats).not.toContain("问题");
    expect(screen.queryByText("10")).not.toBeInTheDocument();
    expect(stats).toContain("1 TODO");
    expect(stats).toContain("1 In Progress");
    expect(stats).toContain("3 Done");
    expect(stats).toContain("5 Close");
    expect(stats).toContain("2 成员");
    expect(container.querySelectorAll(".project-stats .stat-icon")).toHaveLength(5);
    expect(container.querySelectorAll(".project-stats svg[aria-hidden='true']")).toHaveLength(5);
  });

  it("JIRA-50: 新建项目时选择的附件会随项目创建一并上传", async () => {
    const calls: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
      calls.push(`${options?.method ?? "GET"} ${url}`);
      if (options?.method === "POST" && String(url).endsWith("/api/projects")) {
        return {
          ok: true, status: 201,
          json: async () => ({ id: 99, key: "NEW", name: "新项目", description: null, myRole: "Admin", columns: [], members: [] })
        };
      }
      if (options?.method === "POST" && String(url).includes("/api/projects/NEW/attachments")) {
        return { ok: true, status: 200, json: async () => ({ id: 1, fileName: "brief.txt" }) };
      }
      if (String(url).includes("/api/projects")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));

    const { fireEvent } = await import("@testing-library/react");
    renderProjects();
    fireEvent.click(screen.getByRole("button", { name: "新建项目" }));
    fireEvent.change(screen.getByPlaceholderText("例如 MOBILE"), { target: { value: "NEW" } });
    fireEvent.change(screen.getByPlaceholderText("例如 移动端 App"), { target: { value: "新项目" } });
    const file = new File(["hello"], "brief.txt", { type: "text/plain" });
    fireEvent.change(screen.getByLabelText("选择项目附件"), { target: { files: [file] } });
    expect(screen.getByText("brief.txt")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "创建并打开" }));

    await vi.waitFor(() => {
      expect(calls).toContain("POST /api/projects");
      expect(calls.some((call) => call.includes("POST") && call.includes("/api/projects/NEW/attachments"))).toBe(true);
    });
  });
});
