import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GlobalBoardPage from "./GlobalBoardPage";
import GlobalDashboardPage from "./GlobalDashboardPage";
import GlobalSettingsPage from "./GlobalSettingsPage";
import { AuthContext } from "../app-context";

const projects = [
  { id: 1, key: "AP", name: "Agent Pilot", description: null, lead: null, issueCount: 10, openIssueCount: 4, todoCount: 1, inProgressCount: 3, doneCount: 1, closeCount: 5, memberCount: 2, myRole: "Admin", autoMergeAndDeploy: true },
  { id: 2, key: "QUANT", name: "Quant Hub", description: null, lead: null, issueCount: 3, openIssueCount: 1, todoCount: 1, inProgressCount: 0, doneCount: 0, closeCount: 2, memberCount: 1, myRole: "Viewer", autoMergeAndDeploy: false }
];

const dashboard = (total: number, done: number) => ({
  totalIssues: total,
  openIssues: total - done,
  doneIssues: done,
  unassignedIssues: 1,
  completionRate: total === 0 ? 0 : done / total,
  byStatus: [{ columnId: 1, name: "To Do", category: "Todo", count: total - done }, { columnId: 2, name: "Done", category: "Done", count: done }],
  byType: [{ type: "Task", count: total }],
  byPriority: [{ priority: "Medium", count: total }],
  byAssignee: [{ userId: 1, name: "Agent", email: "agent@sso.com", avatarColor: "#2563eb", count: total }],
  activeSprint: null,
  createdLast14Days: [{ date: "2026-12-23", count: total }]
});

const calls: string[] = [];

function renderAt(path: string, element: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}>
        <MemoryRouter initialEntries={[path]}>
          <Routes>
            <Route path={path} element={element} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

describe("AP-89 全局仪表盘与设置", () => {
  beforeEach(() => {
    calls.length = 0;
    localStorage.removeItem("jl:service-management");
    vi.stubGlobal("fetch", vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}` + (init?.body ? " " + String(init.body) : ""));
      if (url.endsWith("/api/projects")) {
        return { ok: true, status: 200, json: async () => projects };
      }
      if (url.includes("/projects/AP/dashboard")) {
        return { ok: true, status: 200, json: async () => dashboard(10, 3) };
      }
      if (url.includes("/projects/QUANT/dashboard")) {
        return { ok: true, status: 200, json: async () => dashboard(5, 1) };
      }
      if (url.includes("/projects/AP") && init?.method === "PUT") {
        return { ok: true, status: 200, json: async () => ({ ...projects[0], autoMergeAndDeploy: false }) };
      }
      if (url.includes("/api/performance")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({
            summary: { totalCalls: 12, failedCalls: 1, averageMs: 120, p50Ms: 90, p95Ms: 640, p99Ms: 980, maxMs: 1200, slowCalls: 1 },
            endpoints: [{
              method: "GET", path: "/api/issues", calls: 8, failedCalls: 0,
              averageMs: 120, p50Ms: 90, p95Ms: 640, p99Ms: 980, maxMs: 1200,
              lastSeenAtUtc: "2026-12-24T09:00:00Z"
            }],
            slowRequests: [],
            truncated: false,
            total: 1,
            page: 1,
            pageSize: 10,
            totalPages: 1
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("仪表盘汇总所有项目的统计并显示 4 个全局 Tab", async () => {
    const { container } = renderAt("/dashboard", <GlobalDashboardPage />);
    expect(await screen.findByText("所有项目概览")).toBeInTheDocument();
    expect([...container.querySelectorAll(".global-tabs .tab")].map((el) => el.textContent)).toEqual(["项目", "看板", "列表", "仪表盘", "设置"]);
    expect(container.querySelector(".global-tabs .tab.active")?.textContent).toBe("仪表盘");
    await waitFor(() => expect(container.querySelector(".kpi-card")?.textContent).toContain("15"));
    const labels = [...container.querySelectorAll(".kpi-card")].map((el) => el.textContent?.replace(/\s+/g, " ").trim());
    expect(labels.some((text) => /总问题\s*15/.test(text ?? ""))).toBe(true);
    expect(labels.some((text) => /已完成\s*4/.test(text ?? ""))).toBe(true);
    expect(container.querySelectorAll(".dashboard-page .panel").length).toBeGreaterThanOrEqual(5);
  });

  it("设置页展示所有项目，管理员可修改自动执行并保存", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("全部设置");
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("API 日志");
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("API 响应统计");
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("服务管理");
    expect([...container.querySelectorAll(".nav-settings-side-item")].map((el) => el.textContent)).toEqual(["全部设置", "API 日志", "API 响应统计", "服务管理"]);
    expect(container.querySelector(".global-tabs .tab.active")?.textContent).toBe("设置");
    await waitFor(() => expect(container.querySelectorAll('table[aria-label="全局项目设置"] tbody tr')).toHaveLength(2));

    const apToggle = screen.getByRole("checkbox", { name: "AP 自动执行" });
    expect((apToggle as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "QUANT 自动执行" }) as HTMLInputElement).disabled).toBe(true);

    fireEvent.click(apToggle);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(calls.some((call) => call.startsWith("PUT") && call.includes("/projects/AP") && call.includes('"autoMergeAndDeploy":false'))).toBe(true));
  });

  it("AP-149 / AP-159: 左侧「API 响应统计」菜单独立展示 API 响应速度统计", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();

    // AP-159: API 响应速度统计已从「全部设置」迁出，只在独立的「API 响应统计」菜单页展示。
    expect(screen.queryByRole("region", { name: "API 响应速度统计" })).toBeNull();
    expect(screen.getByRole("region", { name: "项目设置总览" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /API 响应统计/ }));

    const region = await screen.findByRole("region", { name: "API 响应速度统计" });
    expect(within(region).getAllByText("640 ms").length).toBeGreaterThan(0);
    expect(within(region).getByText("/api/issues")).toBeInTheDocument();
    expect(container.querySelectorAll(".nav-settings-side-item.active")).toHaveLength(1);
    expect(container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("API 响应统计");
    expect(screen.queryByRole("region", { name: "项目设置总览" })).toBeNull();

    // 切回「全部设置」后统计区域不再出现在该 tab。
    fireEvent.click(screen.getByRole("button", { name: /全部设置/ }));
    expect(await screen.findByRole("region", { name: "项目设置总览" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "API 响应速度统计" })).toBeNull();
  });

  it("AP-161: 左侧「服务管理」菜单支持开关、启动参数、日志与添加测试服务", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "服务管理" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /服务管理/ }));

    const region = await screen.findByRole("region", { name: "服务管理" });
    expect(container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("服务管理");
    expect(within(region).getByRole("table", { name: "服务管理列表" })).toBeInTheDocument();

    // 开关：停止后状态文本与日志同步更新。
    const apiToggle = screen.getByRole("checkbox", { name: "Agent Pilot API 开关" });
    expect((apiToggle as HTMLInputElement).checked).toBe(true);
    fireEvent.click(apiToggle);
    expect((screen.getByRole("checkbox", { name: "Agent Pilot API 开关" }) as HTMLInputElement).checked).toBe(false);
    expect(within(region).getByText("服务已停止")).toBeInTheDocument();

    // 启动参数：修改后保存并写入日志。
    const argsInput = screen.getByRole("textbox", { name: "Agent Pilot API 启动参数" });
    fireEvent.change(argsInput, { target: { value: "--port 8082 --debug" } });
    fireEvent.click(screen.getByRole("button", { name: "保存 Agent Pilot API 启动参数" }));
    expect(within(region).getByText("启动参数已保存：--port 8082 --debug")).toBeInTheDocument();

    // 定时表达式与立即运行（Admin 追评「也就是定时任务」）。
    const scheduleInput = screen.getByRole("textbox", { name: "Agent Pilot API 定时表达式" });
    fireEvent.change(scheduleInput, { target: { value: "*/10 * * * *" } });
    fireEvent.click(screen.getByRole("button", { name: "保存 Agent Pilot API 定时表达式" }));
    expect(within(region).getByText("定时表达式已保存：*/10 * * * *")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "立即运行 Agent Pilot API" }));
    expect(within(region).getByText(/手动触发定时任务运行/)).toBeInTheDocument();

    // 查看日志：切换到测试服务日志面板。
    fireEvent.click(screen.getByRole("button", { name: "查看 测试服务 日志" }));
    expect(within(region).getByRole("region", { name: "测试服务 日志" })).toBeInTheDocument();

    // 添加测试服务。
    fireEvent.click(screen.getByRole("button", { name: "添加测试服务" }));
    fireEvent.change(screen.getByRole("textbox", { name: "测试服务名称" }), { target: { value: "本地调试服务" } });
    fireEvent.click(screen.getByRole("button", { name: "确认添加" }));
    expect(within(region).getByText("本地调试服务")).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "本地调试服务 开关" })).toBeInTheDocument();
  });
});

describe("AP-152 全部项目看板排序", () => {
  beforeEach(() => {
    localStorage.removeItem("jl:status-config");
    const issues = [
      {
        id: 1, key: "AP-1", title: "较早更新", type: "Task", priority: "Medium", columnId: 5,
        columnName: "Closed", columnCategory: "Closed", sprintId: null, assignee: null, storyPoints: null,
        commentCount: 0, attachmentCount: 0, updatedAtUtc: "2026-12-24T08:00:00Z", dueDate: null,
        rank: 999, autoExecute: true
      },
      {
        id: 2, key: "AP-2", title: "最新更新", type: "Task", priority: "Medium", columnId: 5,
        columnName: "Closed", columnCategory: "Closed", sprintId: null, assignee: null, storyPoints: null,
        commentCount: 0, attachmentCount: 0, updatedAtUtc: "2026-12-24T09:00:00Z", dueDate: null,
        rank: 1, autoExecute: true
      }
    ];
    vi.stubGlobal("fetch", vi.fn(async (input: string) => {
      const url = String(input);
      if (url.endsWith("/api/projects")) {
        return { ok: true, status: 200, json: async () => [projects[0]] };
      }
      if (url.includes("/projects/AP/issues?sort=updated")) {
        return { ok: true, status: 200, json: async () => issues };
      }
      if (url.endsWith("/projects/AP")) {
        return {
          ok: true,
          status: 200,
          json: async () => ({ ...projects[0], columns: [{ id: 5, name: "Closed", category: "Closed", sortOrder: 5, wipLimit: null }], members: [] })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("最近更新的卡片排在最上面，不被更高的 rank 覆盖", async () => {
    const { container } = renderAt("/board", <GlobalBoardPage />);
    expect(await screen.findByText("最新更新")).toBeInTheDocument();
    const keys = [...container.querySelectorAll(".issue-card .issue-key")].map((element) => element.textContent);
    expect(keys).toEqual(["AP-2", "AP-1"]);
  });
});
