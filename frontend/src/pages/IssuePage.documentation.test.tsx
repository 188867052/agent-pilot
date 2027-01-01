import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import IssuePage from "./IssuePage";

const detail = {
  id: 25,
  key: "AP-345",
  title: "页面显示文档链接",
  description: "<p>描述内容</p>",
  documentationUrl: null as string | null,
  requirementDocument: null as string | null,
  type: "Task",
  priority: "Medium",
  projectId: 5,
  projectKey: "AP",
  projectName: "Agent Pilot",
  column: { id: 14, name: "Todo", category: "Todo", sortOrder: 1, wipLimit: null },
  sprintId: null,
  sprintName: null,
  assignee: null,
  reporter: { id: 1, email: "admin@jira.local", displayName: "陈晓", avatarColor: "#2563eb" },
  storyPoints: null,
  dueDate: null,
  createdAtUtc: "2026-12-01T00:00:00Z",
  updatedAtUtc: "2026-12-20T00:00:00Z",
  completedAtUtc: null,
  rank: 0,
  autoExecute: true,
  comments: [],
  attachments: [],
};

function renderIssue() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{
          isAuthenticated: true,
          accountEmail: "admin@jira.local",
          user: detail.reporter,
          signIn: vi.fn(),
          signOut: vi.fn(),
        }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/issues/AP-345"]}>
            <Routes>
              <Route path="/issues/:issueKey" element={<IssuePage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("AP-345 工单级需求文档 inline edit", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          const body = JSON.parse(String(options.body));
          return {
            ok: true,
            status: 200,
            json: async () => ({ ...detail, requirementDocument: body.requirementDocument }),
          };
        }
        if (url.includes("/issues/key/AP-345")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/AP/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/AP")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({ key: "AP", name: "Agent Pilot", myRole: "Admin", members: [], columns: [] }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("在工单详情页 inline 编辑并保存需求文档，只提交 requirementDocument", async () => {
    renderIssue();
    expect(await screen.findByDisplayValue("页面显示文档链接")).toBeInTheDocument();
    expect(screen.getByText("暂无需求文档")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "添加需求文档" }));
    const input = screen.getByRole("textbox", { name: "需求文档" });
    fireEvent.change(input, { target: { value: "本工单需求文档内容" } });
    fireEvent.click(screen.getByRole("button", { name: "保存" }));

    await waitFor(() => {
      const put = vi
        .mocked(fetch)
        .mock.calls.find((call) => String(call[0]).includes("/issues/25") && call[1]?.method === "PUT");
      expect(put).toBeDefined();
      const body = JSON.parse(String(put![1]?.body));
      expect(Object.keys(body)).toEqual(["requirementDocument"]);
      expect(body.requirementDocument).toBe("本工单需求文档内容");
    });
  });
});
