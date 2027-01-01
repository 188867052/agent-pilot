import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import GlobalBoardPage from "./GlobalBoardPage";

const calls: string[] = [];

const projects = [
  {
    id: 1,
    key: "AP",
    name: "Agent Pilot",
    description: null,
    lead: null,
    issueCount: 1,
    openIssueCount: 1,
    todoCount: 1,
    inProgressCount: 0,
    doneCount: 0,
    closeCount: 0,
    memberCount: 2,
    myRole: "Admin",
    autoMergeAndDeploy: true,
  },
];

const projectDetail = {
  ...projects[0],
  columns: [
    { id: 11, name: "Todo", category: "Todo", sortOrder: 0, wipLimit: null },
    { id: 12, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
  ],
  members: [],
  sprints: [],
};

const issue = {
  id: 101,
  key: "AP-101",
  title: "拖拽测试工单",
  type: "Task",
  priority: "Medium",
  columnId: 11,
  columnName: "Todo",
  columnCategory: "Todo",
  sprintId: null,
  sprintName: null,
  assignee: null,
  storyPoints: null,
  dueDate: null,
  createdAtUtc: "2026-12-25T00:00:00Z",
  updatedAtUtc: "2026-12-25T00:10:00Z",
  completedAtUtc: null,
  rank: 1,
  autoExecute: false,
  commentCount: 0,
  attachmentCount: 0,
};

vi.stubGlobal(
  "fetch",
  vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${String(init.body)}` : ""}`);
    const ok = (data: unknown) => ({ ok: true, status: 200, json: async () => data }) as Response;
    if (url.endsWith("/api/projects")) return ok(projects);
    if (url.endsWith("/api/projects/AP")) return ok(projectDetail);
    if (url.endsWith("/api/projects/AP/issues?sort=updated")) return ok([issue]);
    if (url.includes("/api/issues/101/move")) return ok({ ...issue, columnId: 12, columnCategory: "InProgress" });
    return ok({});
  }),
);

describe("AP-229 全局看板拖拽", () => {
  it("卡片可拖到其他状态列并调用移动接口", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const { container } = render(
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider
          value={{
            isAuthenticated: true,
            accountEmail: "agent@sso.com",
            user: { id: 9, email: "agent@sso.com", displayName: "Agent", avatarColor: "#2563eb" },
            signIn: vi.fn(),
            signOut: vi.fn(),
          }}
        >
          <MemoryRouter initialEntries={["/board"]}>
            <GlobalBoardPage />
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    const card = await screen.findByText("拖拽测试工单");
    const article = card.closest(".issue-card") as HTMLElement;
    await waitFor(() => expect(article.getAttribute("draggable")).toBe("true"));
    const targetColumn = container.querySelectorAll(".board-column")[2] as HTMLElement;
    expect(targetColumn.getAttribute("aria-label")).toContain("In Progress");

    const dataTransfer = { setData: vi.fn(), effectAllowed: "" };
    fireEvent.dragStart(article, { dataTransfer });
    fireEvent.dragOver(targetColumn, { dataTransfer });
    fireEvent.drop(targetColumn, { dataTransfer });

    await waitFor(() =>
      expect(
        calls.some(
          (call) => call.startsWith("POST") && call.includes("/api/issues/101/move") && call.includes('"columnId":12'),
        ),
      ).toBe(true),
    );
  });
});
