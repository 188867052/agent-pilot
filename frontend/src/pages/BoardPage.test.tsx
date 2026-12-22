import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import BoardPage from "./BoardPage";
import { AuthContext } from "../app-context";

const column = { id: 1, name: "To Do", category: "Todo", sortOrder: 1, wipLimit: null };
const issues = Array.from({ length: 45 }, (_, index) => ({
  id: index + 1,
  key: `JIRA-${index + 1}`,
  title: `看板问题 ${index + 1}`,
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
  updatedAtUtc: "2026-12-22T00:00:00Z",
  dueDate: null,
  rank: index,
  autoExecute: true
}));

const project = {
  id: 1,
  key: "JIRA",
  name: "Jira",
  description: null,
  lead: null,
  myRole: "Admin",
  columns: [column],
  members: []
};

const board = {
  columns: [{ column, issues }],
  activeSprint: null,
  sprints: []
};

function renderBoard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "admin@jira.local", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <MemoryRouter initialEntries={["/p/JIRA/board"]}>
          <Routes>
            <Route path="/p/:projectKey/board" element={<BoardPage />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

describe("BoardPage 列内分页", () => {
  beforeEach(() => {
    // 固定视口高度，使动态每页条数稳定为 20（用例按 20 条断言）。
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 2600 });
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/projects/JIRA/board")) {
        return { ok: true, status: 200, json: async () => board };
      }
      if (url.endsWith("/projects/JIRA")) {
        return { ok: true, status: 200, json: async () => project };
      }
      if (url.includes("/projects")) {
        return { ok: true, status: 200, json: async () => [{ key: "JIRA", name: "Jira", issueCount: 45, openIssueCount: 45 }] };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("每列只渲染第一页卡片，分页控件没有下拉框", async () => {
    renderBoard();
    expect(await screen.findByText("看板问题 1")).toBeInTheDocument();
    expect(screen.getAllByText(/^看板问题 \d+$/)).toHaveLength(20);
    expect(screen.queryByText("看板问题 21")).not.toBeInTheDocument();

    const pagination = document.querySelector(".board-pagination");
    expect(pagination).not.toBeNull();
    expect(pagination!.querySelector("select")).toBeNull();
    expect(pagination!.textContent).toContain("第 1–20 条 / 共 45 条");
    expect(document.querySelector(".count-pill")!.textContent).toBe("45");
  });

  it("点击下一页显示后续卡片且可以返回上一页", async () => {
    renderBoard();
    await screen.findByText("看板问题 1");

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("看板问题 21")).toBeInTheDocument();
    expect(screen.queryByText("看板问题 1")).not.toBeInTheDocument();
    expect(screen.getByText("第 21–40 条 / 共 45 条")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    expect(await screen.findByText("看板问题 1")).toBeInTheDocument();
  });

  it("每一列即使只有一页也显示分页条，且列内不使用滚动条样式", async () => {
    const singlePageBoard = {
      columns: [{ column, issues: issues.slice(0, 3) }],
      activeSprint: null,
      sprints: []
    };
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (url.includes("/projects/JIRA/board")) {
        return { ok: true, status: 200, json: async () => singlePageBoard };
      }
      if (url.endsWith("/projects/JIRA")) {
        return { ok: true, status: 200, json: async () => project };
      }
      if (url.includes("/projects")) {
        return { ok: true, status: 200, json: async () => [{ key: "JIRA", name: "Jira", issueCount: 3, openIssueCount: 3 }] };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));

    renderBoard();
    await screen.findByText("看板问题 1");

    // 只有 3 条、不足一页时，列底部仍然显示分页条。
    const pagination = document.querySelector(".board-pagination");
    expect(pagination).not.toBeNull();
    expect(pagination!.textContent).toContain("第 1–3 条 / 共 3 条");
    expect(screen.getByRole("button", { name: "下一页" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "上一页" })).toBeDisabled();
  });
});
