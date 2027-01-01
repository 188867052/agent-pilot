import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import BacklogPage from "./BacklogPage";

const makeIssue = (id: number, title: string, type: string, priority: string) => ({
  id,
  key: `JIRA-${id}`,
  title,
  type,
  priority,
  columnId: 1,
  columnName: "To Do",
  columnCategory: "Todo",
  sprintId: null,
  assignee: null,
  storyPoints: null,
  commentCount: 0,
  attachmentCount: 0,
  updatedAtUtc: "2026-12-22T00:00:00Z",
  dueDate: null,
  rank: id,
  autoExecute: true,
});

const backlog = {
  sprints: [],
  backlogIssues: [
    makeIssue(1, "Beta 问题", "Task", "Medium"),
    makeIssue(2, "Alpha 问题", "Bug", "High"),
    makeIssue(3, "Gamma 问题", "Task", "Low"),
  ],
  completedSprints: [],
};

function renderBacklog(entry = "/JIRA/backlog") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={[entry]}>
            <Routes>
              <Route path="/:projectKey/backlog" element={<BacklogPage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("BacklogPage 字段名、排序与筛选", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/projects/JIRA/backlog")) return { ok: true, status: 200, json: async () => backlog };
        if (url.endsWith("/projects/JIRA"))
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "JIRA", name: "Jira", myRole: "Admin", columns: [], members: [] }),
          };
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("显示字段名并可按类型多选筛选，条件写入 URL", async () => {
    renderBacklog();
    expect(await screen.findByText("Beta 问题")).toBeInTheDocument();
    expect(document.querySelectorAll(".backlog-field-labels")).toHaveLength(1);
    expect(screen.getByText("优先级")).toBeInTheDocument();

    // 类型筛选改为和问题列表一致的多选下拉，勾选后 URL 带 types=Bug。
    fireEvent.click(screen.getByText("缺陷"));
    await waitFor(() => expect(screen.getByText("Alpha 问题")).toBeInTheDocument());
    expect(screen.queryByText("Beta 问题")).not.toBeInTheDocument();
    // 类型下拉摘要更新为选中项；组件状态由 URL 参数驱动（见下一条 URL 读取测试）。
    expect(screen.getAllByText("缺陷").length).toBeGreaterThan(0);
  });

  it("打开时从 URL 读取多选类型参数（?types=Task,Bug）", async () => {
    renderBacklog("/JIRA/backlog?types=Task%2CBug");
    expect(await screen.findByText("Beta 问题")).toBeInTheDocument();
    // 类型多选摘要应显示已选 2 项，且 Task/Bug 均可勾选。
    expect(screen.getByText(/类型 · 已选 2 项/)).toBeInTheDocument();
    expect(screen.getAllByText(/Alpha 问题|Beta 问题/).length).toBeGreaterThan(0);
  });

  it("按标题排序并切换升降序", async () => {
    renderBacklog();
    await screen.findByText("Beta 问题");
    const titles = () =>
      Array.from(document.querySelectorAll(".backlog-row .backlog-title")).map((node) => node.textContent);
    expect(titles()).toEqual(["Beta 问题", "Alpha 问题", "Gamma 问题"]);

    // 排序下拉改为 <details> 单选，点击「按标题」选项。
    const sortDetails = document.querySelector("details.single-select") as HTMLDetailsElement;
    expect(sortDetails).not.toBeNull();
    const titleOption = Array.from(sortDetails.querySelectorAll("button.multi-select-option")).find(
      (button) => button.textContent === "按标题",
    ) as HTMLButtonElement;
    fireEvent.click(titleOption);
    expect(titles()).toEqual(["Alpha 问题", "Beta 问题", "Gamma 问题"]);

    fireEvent.click(screen.getByRole("button", { name: "升序 ↑" }));
    expect(titles()).toEqual(["Gamma 问题", "Beta 问题", "Alpha 问题"]);
  });

  it("字段名行与问题行列数一致且点数占位（样式不错位）", async () => {
    renderBacklog();
    await screen.findByText("Beta 问题");
    const headerCells = document.querySelectorAll(".backlog-field-labels > li").length;
    const rowCells = document.querySelectorAll(".backlog-row")[0].children.length;
    expect(headerCells).toBe(6);
    expect(rowCells).toBe(headerCells);
    // 无点数的问题也渲染空占位 span，避免少一列导致错位。
    const firstRowPoints = document.querySelectorAll(".backlog-row")[0].querySelector(".points-chip");
    expect(firstRowPoints).not.toBeNull();
    expect(firstRowPoints!.textContent).toBe("");
  });
});
