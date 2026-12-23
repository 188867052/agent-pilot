import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import GlobalDashboardPage from "./GlobalDashboardPage";
import GlobalSettingsPage from "./GlobalSettingsPage";
import { AuthContext } from "../app-context";

const projects = [
  { id: 1, key: "AP", name: "Agent Pilot", description: null, lead: null, issueCount: 10, openIssueCount: 4, todoCount: 1, inProgressCount: 3, doneCount: 1, closeCount: 5, memberCount: 2, myRole: "Admin", autoMergeAndDeploy: true },
  { id: 2, key: "QUANT", name: "QuantFold", description: null, lead: null, issueCount: 3, openIssueCount: 1, todoCount: 1, inProgressCount: 0, doneCount: 0, closeCount: 2, memberCount: 1, myRole: "Viewer", autoMergeAndDeploy: false }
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
  byAssignee: [{ userId: 1, name: "Agent", avatarColor: "#2563eb", count: total }],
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
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("仪表盘汇总所有项目的统计并显示 4 个全局 Tab", async () => {
    const { container } = renderAt("/dashboard", <GlobalDashboardPage />);
    expect(await screen.findByText("所有项目概览")).toBeInTheDocument();
    fireEvent.mouseEnter(container.querySelector(".app-menu")!);
    expect([...container.querySelectorAll(".app-menu-dropdown .tab")].map((el) => el.textContent)).toEqual(["项目", "列表", "仪表盘", "设置"]);
    expect(container.querySelector(".app-menu-dropdown .tab.active")?.textContent).toBe("仪表盘");
    await waitFor(() => expect(container.querySelector(".kpi-card")?.textContent).toContain("15"));
    const labels = [...container.querySelectorAll(".kpi-card")].map((el) => el.textContent?.replace(/\s+/g, " ").trim());
    expect(labels.some((text) => /总问题\s*15/.test(text ?? ""))).toBe(true);
    expect(labels.some((text) => /已完成\s*4/.test(text ?? ""))).toBe(true);
    expect(container.querySelectorAll(".dashboard-page .panel").length).toBeGreaterThanOrEqual(5);
  });

  it("设置页展示所有项目，管理员可修改自动执行并保存", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    expect(await screen.findByText("Agent Pilot")).toBeInTheDocument();
    expect(screen.getByText("项目设置总览")).toBeInTheDocument();
    fireEvent.mouseEnter(container.querySelector(".app-menu")!);
    expect(container.querySelector(".app-menu-dropdown .tab.active")?.textContent).toBe("设置");
    await waitFor(() => expect(container.querySelectorAll('table[aria-label="全局项目设置"] tbody tr')).toHaveLength(2));

    const apToggle = screen.getByRole("checkbox", { name: "AP 自动执行" });
    expect((apToggle as HTMLInputElement).checked).toBe(true);
    expect((screen.getByRole("checkbox", { name: "QUANT 自动执行" }) as HTMLInputElement).disabled).toBe(true);

    fireEvent.click(apToggle);
    fireEvent.click(screen.getByRole("button", { name: "保存" }));
    await waitFor(() => expect(calls.some((call) => call.startsWith("PUT") && call.includes("/projects/AP") && call.includes('"autoMergeAndDeploy":false'))).toBe(true));
  });
});
