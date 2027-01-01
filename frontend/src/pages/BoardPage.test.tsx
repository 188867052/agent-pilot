import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import BoardPage from "./BoardPage";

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
  autoExecute: true,
}));

const project = {
  id: 1,
  key: "JIRA",
  name: "Jira",
  description: null,
  lead: null,
  myRole: "Admin",
  columns: [column],
  members: [],
};

const board = {
  columns: [{ column, issues }],
  activeSprint: null,
  sprints: [],
};

function renderBoard() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          isAuthenticated: true,
          accountEmail: "admin@jira.local",
          user: null,
          signIn: vi.fn(),
          signOut: vi.fn(),
        }}
      >
        <MemoryRouter initialEntries={["/JIRA/board"]}>
          <Routes>
            <Route path="/:projectKey/board" element={<BoardPage />} />
          </Routes>
        </MemoryRouter>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("BoardPage 列内分页", () => {
  beforeEach(() => {
    // JIRA-41: 每列每页固定 5 条，与视口高度无关。
    Object.defineProperty(window, "innerHeight", { configurable: true, value: 2600 });
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/projects/JIRA/board")) {
          return { ok: true, status: 200, json: async () => board };
        }
        if (url.endsWith("/projects/JIRA")) {
          return { ok: true, status: 200, json: async () => project };
        }
        if (url.includes("/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ key: "JIRA", name: "Jira", issueCount: 45, openIssueCount: 45 }],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("每列只渲染第一页 5 条卡片，分页控件没有下拉框", async () => {
    renderBoard();
    expect(await screen.findByText("看板问题 1")).toBeInTheDocument();
    expect(screen.getAllByText(/^看板问题 \d+$/)).toHaveLength(5);
    expect(screen.queryByText("看板问题 6")).not.toBeInTheDocument();

    const pagination = document.querySelector(".board-pagination");
    expect(pagination).not.toBeNull();
    expect(pagination!.querySelector("select")).toBeNull();
    expect(pagination!.textContent).toContain("1 / 9");
    expect(document.querySelector(".count-pill")!.textContent).toBe("45");
  });

  it("JIRA-41: 分页信息在列头且只有上一页/下一页，不显示大量页码按钮", async () => {
    renderBoard();
    await screen.findByText("看板问题 1");

    const header = document.querySelector(".board-column-header")!;
    expect(header.querySelector(".board-range-info")!.textContent).toContain("第 1–5 条 / 共 45 条");

    const actions = document.querySelector(".board-pagination-actions")!;
    // 只有 3 个元素：上一页、当前/总页数、下一页，不再是一长串页码按钮。
    expect(actions.children).toHaveLength(3);
    expect(actions.querySelector(".board-page-indicator")!.textContent).toContain("1 / 9");
    expect(actions.textContent).not.toContain("…");
  });

  it("JIRA-61: 列头分页信息与 WIP 上限位于同一标题行且 WIP 文本完整", async () => {
    const wipBoard = {
      columns: [{ column: { ...column, wipLimit: 5 }, issues: issues.slice(0, 3) }],
      activeSprint: null,
      sprints: [],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/projects/JIRA/board")) {
          return { ok: true, status: 200, json: async () => wipBoard };
        }
        if (url.endsWith("/projects/JIRA")) {
          return { ok: true, status: 200, json: async () => project };
        }
        if (url.includes("/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ key: "JIRA", name: "Jira", issueCount: 3, openIssueCount: 3 }],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    renderBoard();
    await screen.findByText("看板问题 1");

    const title = document.querySelector(".board-column-title")!;
    const range = title.querySelector(".board-range-info")!;
    const wip = title.querySelector(".wip")!;
    expect(range.textContent).toContain("第 1–3 条 / 共 3 条");
    expect(wip.textContent.trim()).toBe("/ 5");
    expect(range.parentElement).toBe(title);
    expect(wip.parentElement).toBe(title);
  });

  it("点击下一页显示后续卡片且可以返回上一页", async () => {
    renderBoard();
    await screen.findByText("看板问题 1");

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("看板问题 6")).toBeInTheDocument();
    expect(screen.queryByText("看板问题 1")).not.toBeInTheDocument();
    expect(document.querySelector(".board-range-info")!.textContent).toContain("第 6–10 条 / 共 45 条");
    expect(document.querySelector(".board-page-indicator")!.textContent).toContain("2 / 9");

    fireEvent.click(screen.getByRole("button", { name: "上一页" }));
    expect(await screen.findByText("看板问题 1")).toBeInTheDocument();
  });

  it("AP-92: 只有一页时不显示分页条，且列内不使用滚动条样式", async () => {
    const singlePageBoard = {
      columns: [{ column, issues: issues.slice(0, 3) }],
      activeSprint: null,
      sprints: [],
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/projects/JIRA/board")) {
          return { ok: true, status: 200, json: async () => singlePageBoard };
        }
        if (url.endsWith("/projects/JIRA")) {
          return { ok: true, status: 200, json: async () => project };
        }
        if (url.includes("/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ key: "JIRA", name: "Jira", issueCount: 3, openIssueCount: 3 }],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    renderBoard();
    await screen.findByText("看板问题 1");

    // 只有 3 条、不足一页时，不再显示「上一页 1 / 1 下一页」分页条。
    expect(document.querySelector(".board-pagination")).toBeNull();
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
    expect(screen.queryByRole("button", { name: "上一页" })).toBeNull();
    expect(document.querySelector(".board-range-info")!.textContent).toContain("第 1–3 条 / 共 3 条");
  });

  it("AP-92: 空列不显示分页条", async () => {
    const emptyBoard = { columns: [{ column, issues: [] }], activeSprint: null, sprints: [] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/projects/JIRA/board")) return { ok: true, status: 200, json: async () => emptyBoard };
        if (url.endsWith("/projects/JIRA")) return { ok: true, status: 200, json: async () => project };
        if (url.includes("/projects"))
          return {
            ok: true,
            status: 200,
            json: async () => [{ key: "JIRA", name: "Jira", issueCount: 0, openIssueCount: 0 }],
          };
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    renderBoard();
    await screen.findByText("待办");
    expect(document.querySelector(".board-pagination")).toBeNull();
    expect(screen.queryByRole("button", { name: "下一页" })).toBeNull();
  });

  it("AP-87: autoExecute=true 的卡片右上角显示机器人图标", async () => {
    const { container } = renderBoard();
    await screen.findByText("看板问题 1");
    expect(container.querySelectorAll(".issue-card .auto-execute-badge")).toHaveLength(5);
    expect(container.querySelector(".issue-card-top .auto-execute-badge")).toHaveAttribute(
      "aria-label",
      "自动部署机器人",
    );
  });

  it("AP-80: 看板不提供手动排序，始终请求最近更新排序", async () => {
    renderBoard();
    await screen.findByText("看板问题 1");

    expect(screen.queryByRole("button", { name: "看板排序方式" })).toBeNull();
    expect(localStorage.getItem("jl:board-sort:JIRA")).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some(([url]) => String(url).includes("sort=rank"))).toBe(false);
  });

  it("JIRA-52: 看板快捷搜索栏按编号过滤卡片并可清空恢复", async () => {
    renderBoard();
    await screen.findByText("看板问题 1");

    fireEvent.change(screen.getByLabelText("看板快捷搜索"), { target: { value: "JIRA-42" } });
    expect(await screen.findByText("看板问题 42")).toBeInTheDocument();
    expect(screen.getAllByText(/^看板问题 \d+$/)).toHaveLength(1);
    expect(document.querySelector(".count-pill")!.textContent).toBe("1");

    fireEvent.click(screen.getByRole("button", { name: "清空筛选" }));
    expect(await screen.findByText("看板问题 1")).toBeInTheDocument();
    expect(screen.getAllByText(/^看板问题 \d+$/)).toHaveLength(5);
    expect(document.querySelector(".count-pill")!.textContent).toBe("45");
  });

  it("AP-363: 状态栏默认显示 5 个状态，左右箭头位于状态卡片上方中间且每次点击滑动一格，可按配置调整每页状态数", async () => {
    localStorage.clear();
    const categories = [
      { category: "Draft", name: "Draft" },
      { category: "Todo", name: "Todo" },
      { category: "InProgress", name: "In Progress" },
      { category: "WaitingReply", name: "Waiting Reply" },
      { category: "PendingRelease", name: "Pending Release" },
      { category: "Testing", name: "Testing" },
      { category: "Closed", name: "Closed" },
    ];
    const sevenColumns = categories.map((cat, index) => ({
      column: { ...column, id: index + 1, name: cat.name, category: cat.category },
      issues: [],
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (url.includes("/projects/JIRA/board")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ columns: sevenColumns, activeSprint: null, sprints: [] }),
          };
        }
        if (url.endsWith("/projects/JIRA")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ ...project, columns: sevenColumns.map((c) => c.column) }),
          };
        }
        if (url.includes("/projects")) {
          return {
            ok: true,
            status: 200,
            json: async () => [{ key: "JIRA", name: "Jira", issueCount: 0, openIssueCount: 0 }],
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );

    renderBoard();
    await screen.findByRole("group", { name: "状态栏左右滑动" });
    const columnNames = () =>
      Array.from(document.querySelectorAll(".board-column strong")).map((node) => node.textContent);
    const leftArrow = () => screen.getByRole("button", { name: "向左滑动一个状态" }) as HTMLButtonElement;
    const rightArrow = () => screen.getByRole("button", { name: "向右滑动一个状态" }) as HTMLButtonElement;

    // 默认每页 5 个状态，位于状态卡片上方中间，左箭头在起点禁用。
    await waitFor(() => expect(document.querySelectorAll(".board-column")).toHaveLength(5));
    expect(columnNames()).toEqual(["草稿", "待办", "进行中", "待回复", "待发布"]);
    expect(leftArrow().disabled).toBe(true);
    expect(rightArrow().disabled).toBe(false);

    // 每次点击右箭头滑动一格（仍展示 5 列），直到末尾。
    fireEvent.click(rightArrow());
    expect(columnNames()).toEqual(["待办", "进行中", "待回复", "待发布", "待测试"]);
    expect(leftArrow().disabled).toBe(false);
    fireEvent.click(rightArrow());
    expect(columnNames()).toEqual(["进行中", "待回复", "待发布", "待测试", "已关闭"]);
    expect(rightArrow().disabled).toBe(true);

    // 左箭头同样每次滑动一格。
    fireEvent.click(leftArrow());
    expect(columnNames()).toEqual(["待办", "进行中", "待回复", "待发布", "待测试"]);

    // 调整每页状态数后立即按新数量展示，滑动位置保持并自动收敛在合法范围内。
    localStorage.setItem("jl:board-column-pagination", JSON.stringify({ pageSize: 3 }));
    fireEvent.click(screen.getByRole("button", { name: "状态卡片显示设置" }));
    fireEvent.change(screen.getByRole("combobox", { name: "每页显示状态数" }), { target: { value: "4" } });
    expect(document.querySelectorAll(".board-column")).toHaveLength(4);
    expect(columnNames()).toEqual(["待办", "进行中", "待回复", "待发布"]);
  });
});
