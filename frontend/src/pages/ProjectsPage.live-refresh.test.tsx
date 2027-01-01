import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { DEFAULT_STATS_REFRESH_MS } from "../lib/stats-refresh";
import ProjectsPage from "./ProjectsPage";

const project = (overrides: Record<string, unknown> = {}) => ({
  id: 5,
  key: "JIRA",
  name: "Jira",
  description: "问题跟踪看板",
  issueCount: 10,
  openIssueCount: 2,
  todoCount: 1,
  inProgressCount: 1,
  pendingReleaseCount: 0,
  doneCount: 3,
  closeCount: 5,
  memberCount: 2,
  myRole: "Admin",
  lead: null,
  ...overrides,
});

function renderProjects() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const result = render(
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
  return { queryClient, ...result };
}

const cardStats = () => document.querySelector(".project-grid .project-card .project-stats")?.textContent ?? "";

describe("ProjectsPage AP-256 卡片随统计胶囊一起刷新", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (String(url).includes("/api/projects/reorder") && options?.method === "POST") {
          return { ok: true, status: 200, json: async () => [project({ id: 6, key: "OPS" }), project()] };
        }
        if (String(url).includes("/api/projects")) {
          return { ok: true, status: 200, json: async () => [project()] };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("项目列表数据刷新后卡片统计与顶部汇总一起更新（不再冻结首屏快照）", async () => {
    const { queryClient } = renderProjects();
    await screen.findByText("JIRA");
    expect(cardStats()).toContain("1 待办");
    expect(cardStats()).toContain("1 进行中");
    expect(cardStats()).toContain("0 待发布");
    expect(cardStats()).toContain("3 待验收");

    // 模拟一次轮询返回新计数：待办 1→0、进行中 1→2、待检测 3→4、已关闭 5→6
    act(() => {
      queryClient.setQueryData(
        ["projects"],
        [project({ todoCount: 0, inProgressCount: 2, doneCount: 4, closeCount: 6 })],
      );
    });

    await waitFor(() => expect(cardStats()).toContain("0 待办"));
    expect(cardStats()).toContain("2 进行中");
    expect(cardStats()).toContain("4 待验收");
    expect(cardStats()).toContain("6 已关闭");
    const globalStats = document.querySelector(".global-stats")?.textContent ?? "";
    expect(globalStats).toContain("0 待办");
    expect(globalStats).toContain("2 进行中");
    expect(globalStats).toContain("4 待验收");
  });

  it("拖拽排序后仍保留手工顺序，同时继续跟随最新计数的刷新", async () => {
    const two = [project({ id: 5, key: "JIRA", todoCount: 1 }), project({ id: 6, key: "OPS", todoCount: 2 })];
    vi.mocked(fetch).mockImplementation(async (url: string | URL | Request, options?: RequestInit) => {
      if (String(url).includes("/api/projects/reorder") && options?.method === "POST") {
        return { ok: true, status: 200, json: async () => [two[1], two[0]] } as unknown as Response;
      }
      return { ok: true, status: 200, json: async () => two } as unknown as Response;
    });
    const { queryClient } = renderProjects();
    await screen.findByText("JIRA");
    const cards = () =>
      [...document.querySelectorAll(".project-grid .project-card .project-key")].map((el) => el.textContent?.trim());
    expect(cards()).toEqual(["JIRA", "OPS"]);

    // 拖拽 OPS 到 JIRA 位置
    const grid = document.querySelector(".project-grid")!;
    const cardEls = [...grid.querySelectorAll(".project-card")];
    const dataTransfer = { effectAllowed: "", dropEffect: "", setData: vi.fn(), getData: vi.fn() };
    fireEvent.dragStart(cardEls[1], { dataTransfer });
    fireEvent.dragOver(cardEls[0], { dataTransfer });
    fireEvent.drop(cardEls[0], { dataTransfer });
    fireEvent.dragEnd(cardEls[1]);
    await waitFor(() => expect(cards()).toEqual(["OPS", "JIRA"]));

    // 之后服务端计数变化：顺序保持手工顺序，计数用最新值
    act(() => {
      queryClient.setQueryData(
        ["projects"],
        [project({ id: 5, key: "JIRA", todoCount: 9 }), project({ id: 6, key: "OPS", todoCount: 8 })],
      );
    });
    await waitFor(() => expect(cardStats()).toContain("8 待办"));
    expect(cards()).toEqual(["OPS", "JIRA"]);
    expect(document.querySelector(".project-grid .project-card .project-stats")?.textContent).toContain("8 待办");
  });

  it("卡片轮询复用顶部状态统计的刷新间隔配置（默认 3 秒，可在系统变量调整）", async () => {
    // 默认值即顶部状态统计胶囊使用的同一常量
    expect(DEFAULT_STATS_REFRESH_MS).toBe(3000);
    const fs = await import("node:fs");
    const path = await import("node:path");
    const hook = fs.readFileSync(path.resolve(__dirname, "../hooks/use-project-data.ts"), "utf-8");
    const useProjectsBlock = hook.slice(
      hook.indexOf("export function useProjects"),
      hook.indexOf("export function useProject("),
    );
    expect(useProjectsBlock).toContain("useStatsRefreshMs()");
    expect(useProjectsBlock).toContain("refetchInterval: active ? refreshMs : false");
  });
});
