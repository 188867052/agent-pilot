import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { IssueSummary } from "../lib/types";
import ListPage from "./ListPage";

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
    createdAtUtc: "2026-12-20T00:00:00Z",
    dueDate: null,
    rank: id,
    autoExecute: true,
    ...overrides,
  };
}

const issues = [issue(1, { title: "beta" }), issue(2, { title: "alpha" })];

function renderList(path = "/JIRA/list") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="/:projectKey/list" element={<ListPage />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

function rowTitles() {
  return screen
    .getAllByRole("row")
    .slice(1)
    .map((row) => (row as HTMLTableRowElement).cells[1].textContent ?? "");
}

describe("ListPage 列排序", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/projects/JIRA/sprints") || String(url).includes("/projects/JIRA/backlog")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (String(url).includes("/projects/JIRA")) {
          if (String(url).includes("/issues")) {
            return { ok: true, status: 200, json: async () => issues };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "JIRA", name: "Jira", myRole: "Viewer", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("AP-329: 项目列表展示自动 Merge 与 Hotfix 列", async () => {
    renderList();
    await waitFor(() => expect(rowTitles()).toHaveLength(2));
    expect(screen.getByRole("columnheader", { name: "自动 Merge" })).toBeInTheDocument();
    expect(screen.getByRole("columnheader", { name: "Hotfix" })).toBeInTheDocument();
    expect(document.querySelectorAll(".issue-table .boolean-chip.yes")).toHaveLength(2);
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
    renderList("/JIRA/list?sortBy=title&sortDir=asc");
    await waitFor(() => expect(rowTitles()[0]).toContain("alpha"));
  });
});

describe("ListPage 多选筛选与偏好", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/projects/JIRA/sprints") || String(url).includes("/projects/JIRA/backlog")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (String(url).includes("/projects/JIRA")) {
          if (String(url).includes("/issues")) {
            return { ok: true, status: 200, json: async () => issues };
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "JIRA", name: "Jira", myRole: "Viewer", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  const requestedUrls = () => vi.mocked(globalThis.fetch).mock.calls.map((call) => String(call[0]));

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
    await waitFor(() =>
      expect(requestedUrls().some((url) => url.includes("types=Bug") && url.includes("search=alpha"))).toBe(true),
    );
    expect(screen.getByLabelText("缺陷")).toBeChecked();
  });

  it("AP-207: URL 带 from / to 时透传给查询并回显日期输入", async () => {
    renderList("/JIRA/list?from=2026-12-20&to=2026-12-21");
    await waitFor(() => expect(rowTitles()).toHaveLength(2));
    expect(requestedUrls().some((url) => url.includes("from=2026-12-20") && url.includes("to=2026-12-21"))).toBe(true);
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-20");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-21");

    fireEvent.change(screen.getByLabelText("To"), { target: { value: "2026-12-22" } });
    await waitFor(() => expect(requestedUrls().some((url) => url.includes("to=2026-12-22"))).toBe(true));
  });

  it("AP-207: 兼容旧 createdDate 单日链接为 From = To 范围", async () => {
    renderList("/JIRA/list?createdDate=2026-12-20");
    await waitFor(() => expect(rowTitles()).toHaveLength(2));
    expect(requestedUrls().some((url) => url.includes("from=2026-12-20") && url.includes("to=2026-12-20"))).toBe(true);
    expect(screen.getByLabelText("From")).toHaveValue("2026-12-20");
    expect(screen.getByLabelText("To")).toHaveValue("2026-12-20");
  });

  it("AP-238: dateType=updated 时按更新时间透传 From / To，时间列悬停显示具体时间 tooltip", async () => {
    renderList("/JIRA/list?from=2026-12-20&to=2026-12-21&dateType=updated");
    await waitFor(() => expect(rowTitles()).toHaveLength(2));
    expect(
      requestedUrls().some(
        (url) => url.includes("from=2026-12-20") && url.includes("to=2026-12-21") && url.includes("dateType=updated"),
      ),
    ).toBe(true);
    expect(screen.getByLabelText("时间类型")).toHaveValue("updated");
    expect(screen.getByRole("group", { name: "更新时间范围" })).toBeInTheDocument();

    // 创建时间 / 更新时间两列都渲染为相对时间，hover 弹出具体时间 tooltip。
    const cells = document.querySelectorAll(".relative-time");
    expect(cells.length).toBeGreaterThanOrEqual(2);
    fireEvent.mouseEnter(cells[0]);
    expect(document.querySelector(".time-tooltip")?.textContent).toMatch(/^2026-12-20 \d{2}:\d{2}$/);
    fireEvent.mouseLeave(cells[0]);
    expect(document.querySelector(".time-tooltip")).toBeNull();

    // 切回创建时间后不再传 dateType，范围筛选仍保留。
    fireEvent.change(screen.getByLabelText("时间类型"), { target: { value: "created" } });
    await waitFor(() =>
      expect(requestedUrls().some((url) => url.includes("from=2026-12-20") && !url.includes("dateType="))).toBe(true),
    );
    expect(screen.getByRole("group", { name: "创建时间范围" })).toBeInTheDocument();
  });
});

describe("ListPage 分页信息位置", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) => {
        if (String(url).includes("/projects/JIRA/sprints") || String(url).includes("/projects/JIRA/backlog")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (String(url).includes("/projects/JIRA")) {
          if (String(url).includes("/issues")) return { ok: true, status: 200, json: async () => issues };
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "JIRA", name: "Jira", myRole: "Viewer", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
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
