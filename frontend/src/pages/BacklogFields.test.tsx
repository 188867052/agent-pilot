import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BacklogPage from "./BacklogPage";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";

const makeIssue = (id: number, title: string, type: string, priority: string) => ({
  id, key: `JIRA-${id}`, title, type, priority,
  columnId: 1, columnName: "To Do", columnCategory: "Todo", sprintId: null,
  assignee: null, storyPoints: null, commentCount: 0, attachmentCount: 0,
  updatedAtUtc: "2026-12-22T00:00:00Z", dueDate: null, rank: id, autoExecute: true
});

const backlog = {
  sprints: [],
  backlogIssues: [
    makeIssue(1, "Beta 问题", "Task", "Medium"),
    makeIssue(2, "Alpha 问题", "Bug", "High"),
    makeIssue(3, "Gamma 问题", "Task", "Low")
  ],
  completedSprints: []
};

function renderBacklog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/p/JIRA/backlog"]}>
            <Routes><Route path="/p/:projectKey/backlog" element={<BacklogPage />} /></Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

describe("BacklogPage 字段名、排序与筛选", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/projects/JIRA/backlog")) return { ok: true, status: 200, json: async () => backlog };
      if (url.endsWith("/projects/JIRA")) return { ok: true, status: 200, json: async () => ({ key: "JIRA", name: "Jira", myRole: "Admin", columns: [], members: [] }) };
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("显示字段名并可按类型筛选", async () => {
    renderBacklog();
    expect(await screen.findByText("Beta 问题")).toBeInTheDocument();
    expect(document.querySelectorAll(".backlog-field-labels")).toHaveLength(1);
    expect(screen.getByText("优先级")).toBeInTheDocument();

    fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "Bug" } });
    await waitFor(() => expect(screen.getByText("Alpha 问题")).toBeInTheDocument());
    expect(screen.queryByText("Beta 问题")).not.toBeInTheDocument();
  });

  it("按标题排序并切换升降序", async () => {
    renderBacklog();
    await screen.findByText("Beta 问题");
    const titles = () => Array.from(document.querySelectorAll(".backlog-row .backlog-title")).map((node) => node.textContent);
    expect(titles()).toEqual(["Beta 问题", "Alpha 问题", "Gamma 问题"]);

    fireEvent.change(screen.getAllByRole("combobox")[2], { target: { value: "title" } });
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
