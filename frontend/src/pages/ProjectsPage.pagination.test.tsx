import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import ProjectsPage from "./ProjectsPage";

function makeProject(id: number) {
  return {
    id,
    key: `P${id}`,
    name: `项目 ${id}`,
    description: "描述",
    issueCount: 1,
    openIssueCount: 1,
    todoCount: 1,
    inProgressCount: 0,
    doneCount: 0,
    closeCount: 0,
    memberCount: 1,
    myRole: "Admin",
    lead: null,
    sortOrder: id * 10,
  };
}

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
    </QueryClientProvider>,
  );
}

describe("AP-267 首页项目分页（每页最多 12 个）", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/projects")) {
          return { ok: true, status: 200, json: async () => Array.from({ length: 14 }, (_, i) => makeProject(i + 1)) };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("14 个项目时第一页只显示 12 个，支持翻页与页码跳转", async () => {
    const { container } = renderProjects();
    await screen.findByText("P1");
    expect(container.querySelectorAll(".project-card")).toHaveLength(12);
    expect(screen.queryByText("P13")).not.toBeInTheDocument();
    expect(screen.getByText("第 1–12 个 / 共 14 个项目")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(container.querySelectorAll(".project-card")).toHaveLength(2);
    expect(screen.getByText("P13")).toBeInTheDocument();
    expect(screen.getByText("P14")).toBeInTheDocument();
    expect(screen.queryByText("P1")).not.toBeInTheDocument();
    expect(screen.getByText("第 13–14 个 / 共 14 个项目")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "1" }));
    expect(container.querySelectorAll(".project-card")).toHaveLength(12);
    expect(screen.getByText("P1")).toBeInTheDocument();
  });

  it("不超过 12 个项目时不显示分页控件", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/api/projects")) {
          return { ok: true, status: 200, json: async () => Array.from({ length: 12 }, (_, i) => makeProject(i + 1)) };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
    const { container } = renderProjects();
    await screen.findByText("P12");
    expect(container.querySelectorAll(".project-card")).toHaveLength(12);
    expect(container.querySelector(".projects-pagination")).toBeNull();
  });
});
