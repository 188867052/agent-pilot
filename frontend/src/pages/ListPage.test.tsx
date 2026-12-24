import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ListPage from "./ListPage";
import type { IssueSummary } from "../lib/types";

function issue(id: number, overrides: Partial<IssueSummary> = {}): IssueSummary {
  return {
    id,
    key: `JIRA-${id}`,
    title: `标题 ${id}`,
    type: "Task",
    priority: "Medium",
    columnId: 1,
    columnName: "待办",
    columnCategory: "Todo",
    sprintId: null,
    assignee: null,
    storyPoints: null,
    commentCount: 0,
    attachmentCount: 0,
    updatedAtUtc: "2026-12-20T00:00:00Z",
    dueDate: null,
    rank: id,
    autoExecute: true,
    ...overrides
  };
}

const issues = [
  issue(1, { title: "beta" }),
  issue(2, { title: "alpha" })
];

function renderList(path = "/p/JIRA/list") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/p/:projectKey/list" element={<ListPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function rowTitles() {
  return screen.getAllByRole("row").slice(1).map((row) => (row as HTMLTableRowElement).cells[1].textContent ?? "");
}

describe("ListPage 列排序", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/projects/JIRA/sprints") || String(url).includes("/projects/JIRA/backlog")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (String(url).includes("/projects/JIRA")) {
        if (String(url).includes("/issues")) {
          return { ok: true, status: 200, json: async () => issues };
        }
        return { ok: true, status: 200, json: async () => ({ key: "JIRA", name: "Jira", myRole: "Viewer", members: [], columns: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("点击标题表头按标题升序排序，再点切换为降序", async () => {
    renderList();
    await waitFor(() => expect(rowTitles()).toHaveLength(2));

    fireEvent.click(screen.getByRole("button", { name: /标题/ }));
    await waitFor(() => expect(rowTitles()[0]).toContain("alpha"));

    fireEvent.click(screen.getByRole("button", { name: /标题/ }));
    await waitFor(() => expect(rowTitles()[0]).toContain("beta"));
  });

  it("从 URL 读取排序参数恢复排序状态", async () => {
    renderList("/p/JIRA/list?sortBy=title&sortDir=asc");
    await waitFor(() => expect(rowTitles()[0]).toContain("alpha"));
  });
});

describe("ListPage 多选筛选与偏好", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/projects/JIRA/sprints") || String(url).includes("/projects/JIRA/backlog")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (String(url).includes("/projects/JIRA")) {
        if (String(url).includes("/issues")) {
          return { ok: true, status: 200, json: async () => issues };
        }
        return { ok: true, status: 200, json: async () => ({ key: "JIRA", name: "Jira", myRole: "Viewer", members: [], columns: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  const requestedUrls = () =>
    vi.mocked(globalThis.fetch).mock.calls.map((call) => String(call[0]));

  it("类型下拉可以多选并写入 URL 查询", async () => {
    renderList();
    await waitFor(() => expect(rowTitles()).toHaveLength(2));

    fireEvent.click(screen.getByLabelText("任务"));
    fireEvent.click(screen.getByLabelText("缺陷"));

    await waitFor(() => expect(requestedUrls().some((url) => url.includes("types=Task%2CBug"))).toBe(true));
    expect(window.localStorage.getItem("jl:list-filters:JIRA")).toContain("Task,Bug");
  });

  it("下次进入时恢复保存的筛选条件", async () => {
    window.localStorage.setItem("jl:list-filters:JIRA", JSON.stringify({ types: "Bug", search: "alpha" }));
    renderList();
    await waitFor(() => expect(requestedUrls().some((url) => url.includes("types=Bug") && url.includes("search=alpha"))).toBe(true));
    expect(screen.getByLabelText("缺陷")).toBeChecked();
  });
});

describe("ListPage 分页信息位置", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string) => {
      if (String(url).includes("/projects/JIRA/sprints") || String(url).includes("/projects/JIRA/backlog")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (String(url).includes("/projects/JIRA")) {
        if (String(url).includes("/issues")) return { ok: true, status: 200, json: async () => issues };
        return { ok: true, status: 200, json: async () => ({ key: "JIRA", name: "Jira", myRole: "Viewer", members: [], columns: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("分页条数显示在状态筛选之后且不再占据底部分页栏", async () => {
    renderList();
    await waitFor(() => expect(rowTitles()).toHaveLength(2));
    const info = document.querySelector(".filter-pagination-info");
    expect(info).not.toBeNull();
    expect(info!.textContent).toContain("第 1–2 条 / 共 2 条");
    const statusSelect = document.querySelector(".multi-select");
    expect(statusSelect!.compareDocumentPosition(info!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(document.querySelector(".pagination .pagination-info")).toBeNull();
  });
});

describe("ListPage 批量更新状态", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
      const path = String(url);
      if (path.includes("/move")) {
        const issueId = Number(path.match(/issues\/(\d+)\/move/)?.[1]);
        return { ok: true, status: 200, json: async () => issues.find((item) => item.id === issueId) };
      }
      if (path.includes("/projects/JIRA/sprints") || path.includes("/projects/JIRA/backlog")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (path.includes("/projects/JIRA")) {
        if (path.includes("/issues")) return { ok: true, status: 200, json: async () => issues };
        return {
          ok: true,
          status: 200,
          json: async () => ({
            key: "JIRA",
            name: "Jira",
            myRole: "Member",
            members: [],
            columns: [
              { id: 1, name: "待办", category: "Todo", sortOrder: 0, wipLimit: null },
              { id: 2, name: "进行中", category: "InProgress", sortOrder: 1, wipLimit: null }
            ]
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("AP-156: 勾选本页问题并批量移动到目标状态", async () => {
    renderList();
    await waitFor(() => expect(rowTitles()).toHaveLength(2));

    fireEvent.click(screen.getByRole("checkbox", { name: "选择本页全部问题" }));
    expect(screen.getByText("已选 2 项")).not.toBeNull();
    expect(screen.getByRole("checkbox", { name: "选择 JIRA-1" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "选择 JIRA-2" })).toBeChecked();

    fireEvent.change(screen.getByLabelText("批量目标状态"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "批量更新状态" }));

    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已批量更新 2 个问题的状态"));
    const moves = vi.mocked(globalThis.fetch).mock.calls.filter(([url]) => String(url).includes("/move"));
    expect(moves.map(([url]) => String(url))).toEqual(["/api/issues/1/move", "/api/issues/2/move"]);
    expect(moves.map(([, options]) => JSON.parse(String(options?.body)))).toEqual([
      { columnId: 2, beforeIssueId: null },
      { columnId: 2, beforeIssueId: null }
    ]);
    expect(screen.queryByLabelText("批量目标状态")).toBeNull();
  });
});
