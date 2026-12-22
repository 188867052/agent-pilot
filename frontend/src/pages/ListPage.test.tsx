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
