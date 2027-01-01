import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import GlobalBacklogPage from "./GlobalBacklogPage";

const issue = (key: string, title: string, overrides: Record<string, unknown> = {}) => ({
  id: Number(key.split("-")[1]),
  key,
  title,
  type: "Task",
  priority: "Medium",
  columnId: 1,
  columnName: "To Do",
  columnCategory: "Todo",
  sprintId: null,
  assignee: null,
  storyPoints: null,
  commentCount: 0,
  attachmentCount: 0,
  updatedAtUtc: "2026-12-29T00:00:00Z",
  createdAtUtc: "2026-12-23T00:00:00Z",
  dueDate: null,
  rank: 0,
  autoExecute: true,
  ...overrides,
});

function renderPage() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <MemoryRouter initialEntries={["/backlog"]}>
          <GlobalBacklogPage />
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("GlobalBacklogPage (AP-291)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.endsWith("/api/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              { key: "AP", name: "Agent Pilot" },
              { key: "WS", name: "Workspace" },
            ],
          };
        }
        if (url.includes("/projects/AP/issues?backlog=true")) {
          return {
            ok: true,
            status: 200,
            json: async () => [issue("AP-291", "导航栏UI调整"), issue("AP-290", "中间内容改为屏幕居中")],
          };
        }
        if (url.includes("/projects/WS/issues?backlog=true")) {
          return {
            ok: true,
            status: 200,
            json: async () => [
              issue("WS-86", "UI调整", {
                assignee: { id: 1, displayName: "管理员", email: "admin@sso.com", avatarColor: "#000" },
              }),
            ],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("汇总所有项目未排期的 Backlog 问题并显示在顶栏中部", async () => {
    const { container } = renderPage();
    expect(await screen.findByText("导航栏UI调整")).toBeInTheDocument();
    expect(screen.getByText("中间内容改为屏幕居中")).toBeInTheDocument();
    expect(screen.getByText("UI调整")).toBeInTheDocument();
    expect(screen.getByText("共 3 条")).toBeInTheDocument();
    expect(screen.getByText("3 条未排期问题")).toBeInTheDocument();
    const tabs = [...container.querySelectorAll(".app-header-center .global-view-tabs a.tab")].map(
      (el) => el.textContent,
    );
    expect(tabs).toEqual(["看板", "列表", "Backlog", "仪表盘", "设置"]);
    expect(container.querySelector(".global-view-tabs .tab.active")?.textContent).toBe("Backlog");
    expect(container.querySelector(".global-tabs")).toBeNull();
  });

  it("支持按关键字过滤 Backlog", async () => {
    renderPage();
    expect(await screen.findByText("导航栏UI调整")).toBeInTheDocument();
    const { fireEvent } = await import("@testing-library/react");
    fireEvent.change(screen.getByLabelText("搜索 Backlog"), { target: { value: "ws-86" } });
    await waitFor(() => expect(screen.getByText("共 1 条")).toBeInTheDocument());
    expect(screen.getByText("UI调整")).toBeInTheDocument();
    expect(screen.queryByText("导航栏UI调整")).toBeNull();
  });
});
