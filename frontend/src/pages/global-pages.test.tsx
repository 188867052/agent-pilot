import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import GlobalBoardPage from "./GlobalBoardPage";
import GlobalDashboardPage from "./GlobalDashboardPage";
import GlobalSettingsPage from "./GlobalSettingsPage";

const projects = [
  {
    id: 1,
    key: "AP",
    name: "Agent Pilot",
    description: null,
    lead: null,
    issueCount: 10,
    openIssueCount: 4,
    todoCount: 1,
    inProgressCount: 3,
    doneCount: 1,
    closeCount: 5,
    memberCount: 2,
    myRole: "Admin",
    autoMergeAndDeploy: true,
  },
  {
    id: 2,
    key: "QUANT",
    name: "Quant Hub",
    description: null,
    lead: null,
    issueCount: 3,
    openIssueCount: 1,
    todoCount: 1,
    inProgressCount: 0,
    doneCount: 0,
    closeCount: 2,
    memberCount: 1,
    myRole: "Viewer",
    autoMergeAndDeploy: false,
  },
];

const dashboard = (total: number, done: number) => ({
  totalIssues: total,
  openIssues: total - done,
  doneIssues: done,
  unassignedIssues: 1,
  completionRate: total === 0 ? 0 : done / total,
  byStatus: [
    { columnId: 1, name: "To Do", category: "Todo", count: total - done },
    { columnId: 2, name: "Pending Verification", category: "PendingReview", count: done },
  ],
  byType: [{ type: "Task", count: total }],
  byPriority: [{ priority: "Medium", count: total }],
  byAssignee: [{ userId: 1, name: "Agent", email: "agent@sso.com", avatarColor: "#2563eb", count: total }],
  activeSprint: null,
  createdLast14Days: [{ date: "2026-12-23", count: total }],
});

const calls: string[] = [];

// AP-164：服务管理只保留一个后端驱动的定时任务，测试内维护一份可变状态模拟 GET/PUT/POST。
let staleTaskState = {
  enabled: true,
  thresholdHours: 3,
  staleCount: 2,
  lastRunAtUtc: "2026-12-24T08:00:00Z",
  lastAffectedCount: 1,
  logs: [
    {
      id: 1,
      trigger: "auto",
      ranAtUtc: "2026-12-24T08:00:00Z",
      affectedCount: 1,
      message: "已将 1 个超过 3 小时未更新的「进行中」工单刷回「待办」",
    },
  ],
};

function isStaleTaskUrl(url: string) {
  return url.endsWith("/api/automation/stale-issue-task");
}

function renderAt(path: string, element: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ConfirmProvider>
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider
          value={{
            isAuthenticated: true,
            accountEmail: "agent@sso.com",
            user: null,
            signIn: vi.fn(),
            signOut: vi.fn(),
          }}
        >
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path={path} element={element} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>
    </ConfirmProvider>,
  );
}

describe("AP-89 全局仪表盘与设置", () => {
  beforeEach(() => {
    calls.length = 0;
    staleTaskState = {
      enabled: true,
      thresholdHours: 3,
      staleCount: 2,
      lastRunAtUtc: "2026-12-24T08:00:00Z",
      lastAffectedCount: 1,
      logs: [
        {
          id: 1,
          trigger: "auto",
          ranAtUtc: "2026-12-24T08:00:00Z",
          affectedCount: 1,
          message: "已将 1 个超过 3 小时未更新的「进行中」工单刷回「待办」",
        },
      ],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${String(init.body)}` : ""}`);
        if (url.endsWith("/api/projects")) {
          return { ok: true, status: 200, json: async () => projects };
        }
        if (url.includes("/projects/AP/dashboard")) {
          return { ok: true, status: 200, json: async () => dashboard(10, 3) };
        }
        if (url.includes("/projects/QUANT/dashboard")) {
          return { ok: true, status: 200, json: async () => dashboard(5, 1) };
        }
        if (url.endsWith("/api/automation/stale-issue-task/run") && init?.method === "POST") {
          const message = `已将 ${staleTaskState.staleCount} 个超过 ${staleTaskState.thresholdHours} 小时未更新的「进行中」工单刷回「待办」`;
          const affectedCount = staleTaskState.staleCount;
          staleTaskState = {
            ...staleTaskState,
            staleCount: 0,
            lastRunAtUtc: "2026-12-24T09:30:00Z",
            lastAffectedCount: affectedCount,
            logs: [
              { id: 2, trigger: "manual", ranAtUtc: "2026-12-24T09:30:00Z", affectedCount, message },
              ...staleTaskState.logs,
            ],
          };
          return {
            ok: true,
            status: 200,
            json: async () => ({
              executed: true,
              affectedCount,
              message,
              affectedIssues: ["AP-2", "AP-3"],
              state: staleTaskState,
            }),
          };
        }
        if (url.includes("/api/automation/stale-issue-task/logs")) {
          if (init?.method === "DELETE") {
            const deletedCount = staleTaskState.logs.length;
            staleTaskState = { ...staleTaskState, logs: [] };
            return {
              ok: true,
              status: 200,
              json: async () => ({ deletedCount, message: `已清理 ${deletedCount} 条运行日志` }),
            };
          }
          const parsed = new URL(url, "http://localhost");
          const page = Number(parsed.searchParams.get("page") ?? "1");
          const pageSize = Number(parsed.searchParams.get("pageSize") ?? "10");
          const start = (page - 1) * pageSize;
          return {
            ok: true,
            status: 200,
            json: async () => ({
              items: staleTaskState.logs.slice(start, start + pageSize),
              total: staleTaskState.logs.length,
              page,
              pageSize,
            }),
          };
        }
        if (isStaleTaskUrl(url)) {
          if (init?.method === "PUT" && init.body) {
            const payload = JSON.parse(String(init.body));
            staleTaskState = {
              ...staleTaskState,
              enabled: Boolean(payload.enabled),
              thresholdHours: Number(payload.thresholdHours),
            };
          }
          return { ok: true, status: 200, json: async () => staleTaskState };
        }
        if (url.includes("/projects/AP") && init?.method === "PUT") {
          return { ok: true, status: 200, json: async () => ({ ...projects[0], autoMergeAndDeploy: false }) };
        }
        // AP-176：系统变量表接口（单表 key/value）。
        if (url.includes("/api/system-variables")) {
          if (init?.method === "PUT") {
            const value = JSON.parse(String(init.body)).value;
            return {
              ok: true,
              status: 200,
              json: async () => ({ key: url.split("/").pop(), value, updatedAtUtc: "2026-12-24T09:00:00Z" }),
            };
          }
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/api/performance")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              summary: {
                totalCalls: 12,
                failedCalls: 1,
                averageMs: 120,
                p50Ms: 90,
                p95Ms: 640,
                p99Ms: 980,
                maxMs: 1200,
                slowCalls: 1,
              },
              endpoints: [
                {
                  method: "GET",
                  path: "/api/issues",
                  calls: 8,
                  failedCalls: 0,
                  averageMs: 120,
                  p50Ms: 90,
                  p95Ms: 640,
                  p99Ms: 980,
                  maxMs: 1200,
                  lastSeenAtUtc: "2026-12-24T09:00:00Z",
                },
              ],
              slowRequests: [],
              truncated: false,
              total: 1,
              page: 1,
              pageSize: 10,
              totalPages: 1,
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("仪表盘汇总所有项目的统计并显示 4 个全局 Tab", async () => {
    const { container } = renderAt("/dashboard", <GlobalDashboardPage />);
    expect(await screen.findByText("所有项目概览")).toBeInTheDocument();
    expect([...container.querySelectorAll(".global-view-tabs a.tab")].map((el) => el.textContent)).toEqual([
      "看板",
      "列表",
      "Backlog",
      "仪表盘",
      "设置",
    ]);
    expect(container.querySelector(".global-view-tabs .tab.active")?.textContent).toBe("仪表盘");
    await waitFor(() => expect(container.querySelector(".kpi-card")?.textContent).toContain("15"));
    const labels = [...container.querySelectorAll(".kpi-card")].map((el) =>
      el.textContent?.replace(/\s+/g, " ").trim(),
    );
    expect(labels.some((text) => /总问题\s*15/.test(text ?? ""))).toBe(true);
    expect(labels.some((text) => /已完成\s*4/.test(text ?? ""))).toBe(true);
    expect(container.querySelectorAll(".dashboard-page .panel").length).toBeGreaterThanOrEqual(5);
  });

  it("设置页展示所有项目，管理员可修改自动执行并保存", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("显示设置");
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("API 日志");
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("API 响应统计");
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("服务管理");
    expect(container.querySelector(".nav-settings-sidebar")?.textContent).toContain("MCP");
    // AP-276：左侧目录保留，「状态设置 / MCP 调用日志 / Agent 处理日志」合并进对应目录项的内容区顶部 Tab。
    // AP-295：项目设置并入「显示设置」页签，目录项「Agent 管理」更名为「Agent 状态」。
    expect([...container.querySelectorAll(".nav-settings-side-item")].map((el) => el.textContent)).toEqual([
      "显示设置",
      "API 日志",
      "API 响应统计",
      "SQL 性能统计",
      "业务指标",
      "服务管理",
      "MCP",
      "Release 日志",
      "Agent 状态",
      "系统监控",
      "系统告警",
    ]);
    expect([...container.querySelectorAll(".nav-settings-subtab")].map((el) => el.textContent)).toEqual([
      "显示设置",
      "状态设置",
      "项目设置",
    ]);
    expect(container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("显示设置");
    // AP-291：未选择项目时不显示「项目」按钮；AP-293：顶栏中部视图导航为 看板 / 列表 / Backlog / 仪表盘 / 设置。
    expect([...container.querySelectorAll(".global-view-tabs a.tab")].map((el) => el.textContent)).toEqual([
      "看板",
      "列表",
      "Backlog",
      "仪表盘",
      "设置",
    ]);
    // AP-293：设置页对应顶栏「设置」入口高亮。
    expect(container.querySelector(".global-view-tabs .tab.active")?.textContent).toBe("设置");
    fireEvent.click(screen.getByRole("tab", { name: "项目设置" }));
    await waitFor(() =>
      expect(container.querySelectorAll('table[aria-label="全局项目设置"] tbody tr')).toHaveLength(2),
    );

    const apToggle = screen.getByRole("checkbox", { name: "AP 自动执行" });
    expect((apToggle as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "QUANT 自动执行" }) as HTMLInputElement).disabled).toBe(true);

    fireEvent.click(apToggle);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.startsWith("PUT") && call.includes("/projects/AP") && call.includes('"autoMergeAndDeploy":false'),
        ),
      ).toBe(true),
    );
  });

  it("AP-144: 设置页移除保存设置按钮，搜索框固定常显，修改立即生效", async () => {
    window.localStorage.removeItem("jl:nav-visibility");
    window.localStorage.removeItem("jl:status-config");
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();

    expect(screen.queryByRole("button", { name: "保存设置" })).toBeNull();
    const search = screen.getByRole("searchbox", { name: "搜索设置" });
    expect(search).toHaveClass("nav-settings-search");
    expect(container.querySelector(".nav-settings-toolbar .nav-settings-search")).toBe(search);

    // 取消勾选导航链接后无需点击保存，立即写入本地配置。
    fireEvent.click(screen.getByRole("checkbox", { name: "全局导航链接：显示列表" }));
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}");
      expect(saved["global:issues"]).toBe(false);
    });

    // AP-237: 系统设置可配置是否显示「其他站点快捷链接」下拉。
    fireEvent.click(screen.getByRole("checkbox", { name: "全局导航链接：显示其他站点快捷链接" }));
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem("jl:nav-visibility") ?? "{}");
      expect(saved["global:sites"]).toBe(false);
    });

    // 状态显示名称修改同样立即生效（AP-214 / AP-276：状态配置合并为「显示设置」目录项顶部「状态设置」Tab）。
    fireEvent.click(container.querySelector('[role="tab"].nav-settings-subtab:not(.active)')!);
    fireEvent.change(screen.getByLabelText("状态名称：Todo"), { target: { value: "待处理" } });
    await waitFor(() => {
      const saved = JSON.parse(window.localStorage.getItem("jl:status-config") ?? "{}");
      expect(saved.labels.Todo).toBe("待处理");
    });
    window.localStorage.removeItem("jl:nav-visibility");
    window.localStorage.removeItem("jl:status-config");
  });

  it("AP-225: 去掉「最近访问」后系统变量表只保留状态统计刷新间隔", async () => {
    window.localStorage.removeItem("jl:system-variables");
    renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();

    // 最近访问入口与配置均已移除：没有对应输入框，系统变量表只剩一行。
    expect(screen.queryByRole("spinbutton", { name: "最近访问最多显示条数" })).toBeNull();
    expect(screen.queryByText("最近访问最多显示条数")).toBeNull();
    expect(screen.queryByText("最近访问")).toBeNull();
    const tables = screen.getAllByRole("table", { name: "系统变量表" });
    expect(tables).toHaveLength(1);
    const rows = within(tables[0]).getAllByRole("row").slice(1);
    expect(rows).toHaveLength(1);
    expect(within(rows[0]).getByText("状态统计自动刷新间隔（秒）")).toBeInTheDocument();

    const refreshInput = within(rows[0]).getByRole("spinbutton", { name: "状态统计自动刷新间隔（秒）" });
    expect((refreshInput as HTMLInputElement).value).toBe("3");
    // AP-314：页面挂载/首次渲染不得把本地默认值 PUT 回系统变量表（否则会用 3 覆盖数据库里已保存的值）。
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(
      calls.some((entry) => entry.startsWith("PUT ") && entry.includes("/api/system-variables/stats.refreshSeconds")),
    ).toBe(false);
    fireEvent.change(refreshInput, { target: { value: "1" } });
    await waitFor(() =>
      expect(
        calls.some((entry) => entry.startsWith("PUT ") && entry.includes("/api/system-variables/stats.refreshSeconds")),
      ).toBe(true),
    );

    // 旧的「一个变量一个表单块」布局已移除。
    expect(document.querySelectorAll("#settings-system .nav-settings-interval-field")).toHaveLength(0);
    window.localStorage.removeItem("jl:system-variables");
  });

  it("AP-168: 设置左侧每个菜单都有独立 URL，可直接分享打开", async () => {
    const renderTab = (path: string) => {
      const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      return render(
        <ConfirmProvider>
          <QueryClientProvider client={queryClient}>
            <AuthContext.Provider
              value={{
                isAuthenticated: true,
                accountEmail: "agent@sso.com",
                user: null,
                signIn: vi.fn(),
                signOut: vi.fn(),
              }}
            >
              <MemoryRouter initialEntries={[path]}>
                <Routes>
                  <Route path="/settings" element={<GlobalSettingsPage />} />
                </Routes>
              </MemoryRouter>
            </AuthContext.Provider>
          </QueryClientProvider>
        </ConfirmProvider>,
      );
    };

    const services = renderTab("/settings?tab=services");
    expect(await screen.findByRole("region", { name: "服务管理" })).toBeInTheDocument();
    expect(services.container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("服务管理");
    services.unmount();

    const performance = renderTab("/settings?tab=performance");
    expect(await screen.findByRole("region", { name: "API 响应速度统计" })).toBeInTheDocument();
    expect(performance.container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("API 响应统计");
    performance.unmount();

    // AP-158: 「MCP」菜单独立展示 MCP 端点、认证与工具说明。
    const mcp = renderTab("/settings?tab=mcp");
    const mcpRegion = await screen.findByRole("region", { name: "MCP" });
    expect(within(mcpRegion).getAllByText(/\/api\/mcp/).length).toBeGreaterThan(0);
    expect(mcp.container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("MCP");
    // AP-276：MCP 调用日志合并为「MCP」目录项内容区顶部的 Tab。
    expect([...mcp.container.querySelectorAll(".nav-settings-subtab")].map((el) => el.textContent)).toEqual([
      "MCP 服务",
      "MCP 调用日志",
    ]);
    expect(mcp.container.querySelector(".nav-settings-subtab.active")?.textContent).toBe("MCP 服务");
    expect(within(mcpRegion).getByRole("table", { name: "MCP 工具" })).toBeInTheDocument();
    expect(within(mcpRegion).getByText(/未实现方法返回 -32601 Method not found/)).toBeInTheDocument();
  });

  it("AP-149 / AP-159: 左侧「API 响应统计」菜单独立展示 API 响应速度统计", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();

    // AP-159 / AP-214: API 响应速度统计只在独立的「API 响应统计」菜单展示。
    expect(screen.queryByRole("region", { name: "API 响应速度统计" })).toBeNull();
    fireEvent.click(screen.getByRole("tab", { name: "项目设置" }));
    expect(screen.getByRole("region", { name: "项目设置总览" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /API 响应统计/ }));

    const region = await screen.findByRole("region", { name: "API 响应速度统计" });
    expect(within(region).getAllByText("640 ms").length).toBeGreaterThan(0);
    expect(within(region).getByText("/api/issues")).toBeInTheDocument();
    expect(container.querySelectorAll(".nav-settings-side-item.active")).toHaveLength(1);
    expect(container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("API 响应统计");
    expect(screen.queryByRole("region", { name: "项目设置总览" })).toBeNull();

    // 切回「显示设置」目录项后统计区域不再出现在该 tab。
    fireEvent.click(
      [...container.querySelectorAll(".nav-settings-side-item")].find((el) => el.textContent?.includes("显示设置"))!,
    );
    expect(await screen.findByRole("table", { name: "系统变量表" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "项目设置总览" })).toBeNull();
    expect(screen.queryByRole("region", { name: "API 响应速度统计" })).toBeNull();
  });

  it("AP-164: 「服务管理」只保留超时未更新工单自动回退定时任务，可设置小时数、开关与手动触发", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "服务管理" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: /服务管理/ }));

    const region = await screen.findByRole("region", { name: "服务管理" });
    expect(container.querySelector(".nav-settings-side-item.active")?.textContent).toBe("服务管理");

    // 只保留一个真实定时任务：不再有假的本地服务表格、启动参数、定时表达式。
    const logRegion = await screen.findByRole("region", { name: "定时任务运行日志" });
    expect(within(region).queryByRole("table")).toBeNull();
    expect(within(region).queryByText(/启动参数/)).toBeNull();
    expect(within(region).queryByText(/定时表达式/)).toBeNull();
    expect(await within(region).findByText(/当前符合条件/)).toHaveTextContent("当前符合条件：2 个工单");
    expect(within(region).getByText("已启用")).toBeInTheDocument();
    expect(within(logRegion).getByText(/已将 1 个超过 3 小时未更新的「进行中」工单刷回「待办」/)).toBeInTheDocument();
    expect(await within(logRegion).findByText("第 1 / 1 页 · 共 1 条")).toBeInTheDocument();

    // 设置超时小时数并保存。
    const hoursInput = screen.getByRole("spinbutton", { name: "超时未更新小时数" });
    expect((hoursInput as HTMLInputElement).value).toBe("3");
    fireEvent.change(hoursInput, { target: { value: "5" } });
    fireEvent.click(screen.getByRole("button", { name: "保存定时任务设置" }));
    expect(await screen.findByText("已保存：超过 5 小时未更新自动刷回「待办」")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.startsWith("PUT") &&
            call.includes("/api/automation/stale-issue-task") &&
            call.includes('"thresholdHours":5'),
        ),
      ).toBe(true),
    );

    // 开关：关闭后立即落库并刷新状态文本。
    const toggle = screen.getByRole("checkbox", { name: "定时任务开关" });
    expect((toggle as HTMLInputElement).checked).toBe(true);
    fireEvent.click(toggle);
    expect(await screen.findByText("定时任务已停用")).toBeInTheDocument();
    await waitFor(() =>
      expect(
        calls.some(
          (call) =>
            call.startsWith("PUT") &&
            call.includes("/api/automation/stale-issue-task") &&
            call.includes('"enabled":false'),
        ),
      ).toBe(true),
    );
    expect((screen.getByRole("checkbox", { name: "定时任务开关" }) as HTMLInputElement).checked).toBe(false);
    expect(within(region).getByText("已停用")).toBeInTheDocument();

    // 非法小时数在本地拦截，不发请求。
    const putCountBefore = calls.filter((call) => call.startsWith("PUT")).length;
    fireEvent.change(screen.getByRole("spinbutton", { name: "超时未更新小时数" }), { target: { value: "0" } });
    fireEvent.click(screen.getByRole("button", { name: "保存定时任务设置" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("超时小时数需为 1 ~ 720 之间的整数");
    expect(calls.filter((call) => call.startsWith("PUT")).length).toBe(putCountBefore);

    // 手动触发：POST /run，刷新上次运行、计数与日志。
    fireEvent.click(screen.getByRole("button", { name: "手动触发定时任务" }));
    expect(await screen.findByText(/已手动触发/)).toBeInTheDocument();
    expect(calls.some((call) => call.startsWith("POST") && call.includes("/api/automation/stale-issue-task/run"))).toBe(
      true,
    );
    await waitFor(() =>
      expect(within(logRegion).getByText(/已将 2 个超过 5 小时未更新的「进行中」工单刷回「待办」/)).toBeInTheDocument(),
    );
    expect(within(region).getByText(/当前符合条件/)).toHaveTextContent("当前符合条件：0 个工单");
    expect(within(logRegion).getByText("手动")).toBeInTheDocument();
    expect(within(logRegion).getByText("自动")).toBeInTheDocument();
  });

  it("WS-30: 运行日志支持分页浏览与一键清理", async () => {
    staleTaskState = {
      ...staleTaskState,
      logs: Array.from({ length: 12 }, (_, index) => ({
        id: 100 + index,
        trigger: index % 2 === 0 ? "manual" : "auto",
        ranAtUtc: "2026-12-24T08:00:00Z",
        affectedCount: 0,
        message: `第 ${index + 1} 条运行日志`,
      })),
    };
    renderAt("/settings", <GlobalSettingsPage />);
    fireEvent.click(await screen.findByRole("button", { name: /服务管理/ }));

    const logRegion = await screen.findByRole("region", { name: "定时任务运行日志" });
    expect(await within(logRegion).findByText("第 1 / 2 页 · 共 12 条")).toBeInTheDocument();
    expect(within(logRegion).getByText("第 1 条运行日志")).toBeInTheDocument();
    expect(within(logRegion).queryByText("第 11 条运行日志")).toBeNull();

    fireEvent.click(within(logRegion).getByRole("button", { name: "运行日志下一页" }));
    expect(await within(logRegion).findByText("第 2 / 2 页 · 共 12 条")).toBeInTheDocument();
    expect(within(logRegion).getByText("第 11 条运行日志")).toBeInTheDocument();
    expect(within(logRegion).getByText("第 12 条运行日志")).toBeInTheDocument();

    fireEvent.click(within(logRegion).getByRole("button", { name: "清理运行日志" }));
    fireEvent.click(await screen.findByRole("button", { name: "确认清理" }));
    expect(await screen.findByText("已清理 12 条运行日志")).toBeInTheDocument();
    await waitFor(() => expect(within(logRegion).getByText("暂无运行记录")).toBeInTheDocument());
    expect(
      calls.some((call) => call.startsWith("DELETE") && call.includes("/api/automation/stale-issue-task/logs")),
    ).toBe(true);
  });
});

describe("AP-152 全部项目看板排序", () => {
  beforeEach(() => {
    localStorage.removeItem("jl:status-config");
    const issues = [
      {
        id: 1,
        key: "AP-1",
        title: "较早更新",
        type: "Task",
        priority: "Medium",
        columnId: 5,
        columnName: "Closed",
        columnCategory: "Closed",
        sprintId: null,
        assignee: null,
        storyPoints: null,
        commentCount: 0,
        attachmentCount: 0,
        updatedAtUtc: "2026-12-24T08:00:00Z",
        dueDate: null,
        rank: 999,
        autoExecute: true,
      },
      {
        id: 2,
        key: "AP-2",
        title: "最新更新",
        type: "Task",
        priority: "Medium",
        columnId: 5,
        columnName: "Closed",
        columnCategory: "Closed",
        sprintId: null,
        assignee: null,
        storyPoints: null,
        commentCount: 0,
        attachmentCount: 0,
        updatedAtUtc: "2026-12-24T09:00:00Z",
        dueDate: null,
        rank: 1,
        autoExecute: true,
      },
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string) => {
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
            json: async () => ({
              ...projects[0],
              columns: [{ id: 5, name: "Closed", category: "Closed", sortOrder: 5, wipLimit: null }],
              members: [],
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("最近更新的卡片排在最上面，不被更高的 rank 覆盖", async () => {
    // AP-363：默认只显示前 5 个状态，本用例的卡片在 Closed（第 8 个状态），放宽每页状态数以聚焦排序断言。
    localStorage.setItem("jl:board-column-pagination", JSON.stringify({ pageSize: 8 }));
    const { container } = renderAt("/board", <GlobalBoardPage />);
    expect(await screen.findByText("最新更新")).toBeInTheDocument();
    const keys = [...container.querySelectorAll(".issue-card .issue-key")].map((element) => element.textContent);
    expect(keys).toEqual(["AP-2", "AP-1"]);
  });

  it("AP-363: 全部项目看板状态卡片上方居中左右箭头，每次点击滑动一格", async () => {
    localStorage.removeItem("jl:board-column-pagination");
    const { container } = renderAt("/board", <GlobalBoardPage />);
    const group = await screen.findByRole("group", { name: "状态栏左右滑动" });
    await waitFor(() => expect(container.querySelectorAll(".board-column")).toHaveLength(5));
    const columnNames = () =>
      [...container.querySelectorAll(".board-column strong")].map((element) => element.textContent);
    expect(columnNames()).toEqual(["草稿", "待办", "进行中", "待回复", "待发布"]);
    // 箭头容器位于状态卡片（.board）上方。
    const board = container.querySelector(".board")!;
    expect(group.compareDocumentPosition(board) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    const leftArrow = screen.getByRole("button", { name: "向左滑动一个状态" }) as HTMLButtonElement;
    const rightArrow = screen.getByRole("button", { name: "向右滑动一个状态" }) as HTMLButtonElement;
    expect(leftArrow.disabled).toBe(true);
    expect(rightArrow.disabled).toBe(false);

    fireEvent.click(rightArrow);
    expect(columnNames()).toEqual(["待办", "进行中", "待回复", "待发布", "待测试"]);
    expect(leftArrow.disabled).toBe(false);
    fireEvent.click(leftArrow);
    expect(columnNames()).toEqual(["草稿", "待办", "进行中", "待回复", "待发布"]);
  });
});
