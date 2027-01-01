import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import BacklogPage from "./BacklogPage";

const sprint = {
  id: 7,
  key: "JIRA",
  name: "Sprint 1",
  goal: null,
  state: "Future",
  startDate: null,
  endDate: null,
  issueCount: 12,
  doneCount: 0,
  totalPoints: 0,
  donePoints: 0,
};

const issues = Array.from({ length: 12 }, (_, index) => ({
  id: index + 1,
  key: `JIRA-${index + 1}`,
  title: `Backlog 问题 ${index + 1}`,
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

const backlog = {
  sprints: [{ sprint, issues }],
  backlogIssues: issues.map((item) => ({
    ...item,
    id: item.id + 100,
    key: `JIRA-${item.id + 100}`,
    title: `未规划 ${item.id}`,
  })),
  completedSprints: [],
};

function renderBacklog() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/JIRA/backlog"]}>
            <Routes>
              <Route path="/:projectKey/backlog" element={<BacklogPage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("BacklogPage 分页", () => {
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

  it("每个冲刺区与 Backlog 区独立分页，首屏各显示 10 条", async () => {
    renderBacklog();
    expect(await screen.findByText("Backlog 问题 1")).toBeInTheDocument();
    expect(screen.getAllByText(/Backlog 问题 \d+$/)).toHaveLength(10);
    expect(screen.getAllByText(/未规划 \d+$/)).toHaveLength(10);
    expect(screen.queryByText("Backlog 问题 11")).not.toBeInTheDocument();
    expect(screen.getAllByText(/第 1–10 条 \/ 共 12 条/)).toHaveLength(2);
  });

  it("点击下一页显示后续问题且不影响另一区页码", async () => {
    renderBacklog();
    await screen.findByText("Backlog 问题 1");
    const nextButtons = screen.getAllByRole("button", { name: "下一页" });
    fireEvent.click(nextButtons[1]);
    await waitFor(() => expect(screen.getByText("未规划 11")).toBeInTheDocument());
    expect(screen.getByText("Backlog 问题 1")).toBeInTheDocument();
  });

  it("JIRA-62: 点击编辑迭代打开预填表单并提交 PUT 保存", async () => {
    renderBacklog();
    await screen.findByText("Backlog 问题 1");

    fireEvent.click(screen.getByRole("button", { name: "编辑迭代" }));
    const nameInput = screen.getByLabelText("编辑迭代名称") as HTMLInputElement;
    expect(nameInput.value).toBe("Sprint 1");

    fireEvent.change(nameInput, { target: { value: "Sprint 1 · 调整" } });
    fireEvent.click(screen.getByRole("button", { name: "保存迭代" }));

    await waitFor(() => {
      const put = (globalThis.fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(
        (call: unknown[]) =>
          typeof call[0] === "string" &&
          String(call[0]).endsWith("/api/sprints/7") &&
          (call[1] as RequestInit | undefined)?.method === "PUT",
      );
      expect(put).toBeTruthy();
      expect(JSON.parse(String((put![1] as RequestInit).body)).name).toBe("Sprint 1 · 调整");
    });
  });

  it("不再提供快捷链接与跳转式快捷搜索，筛选栏与问题列表一致", async () => {
    renderBacklog();
    await screen.findByText("Backlog 问题 1");
    expect(screen.queryByRole("link", { name: "看板" })).toBeNull();
    expect(screen.queryByRole("link", { name: "问题列表" })).toBeNull();
    expect(screen.queryByRole("link", { name: "报表" })).toBeNull();
    expect(document.querySelector(".quick-search-bar")).toBeNull();
    expect(document.querySelector(".backlog-filters .multi-select")).not.toBeNull();
    expect(screen.getByRole("button", { name: "清空筛选" })).toBeInTheDocument();
  });
});
