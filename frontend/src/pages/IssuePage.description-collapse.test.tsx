import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import IssuePage from "./IssuePage";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";

const detail = {
  id: 25,
  key: "WORKSPACE-38",
  title: "每日备份脚本失败告警",
  description: "<p>短描述</p>",
  type: "Bug",
  priority: "Highest",
  projectId: 5,
  projectKey: "WORKSPACE",
  projectName: "Workspace",
  column: { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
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
  attachments: []
};

function renderIssue() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "admin@jira.local", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={["/issues/WORKSPACE-38"]}>
            <Routes>
              <Route path="/issues/:issueKey" element={<IssuePage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

function stubDescription(description: string) {
  const current = { ...detail, description };
  vi.stubGlobal("fetch", vi.fn(async (url: string) => {
    if (url.includes("/issues/key/WORKSPACE-38")) {
      return { ok: true, status: 200, json: async () => current };
    }
    if (url.includes("/projects/WORKSPACE/sprints")) {
      return { ok: true, status: 200, json: async () => [] };
    }
    if (url.includes("/projects/WORKSPACE")) {
      return {
        ok: true,
        status: 200,
        json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] })
      };
    }
    return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
  }));
}

/** jsdom 没有布局：按描述正文的滚动高度模拟真实渲染高度。 */
function mockBodyHeight(height: number) {
  return vi.spyOn(HTMLElement.prototype, "scrollHeight", "get").mockImplementation(function (this: HTMLElement) {
    return this.classList.contains("issue-description-body") ? height : 0;
  });
}

describe("IssuePage AP-255 描述框折叠", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("短描述：不显示折叠按钮，查看态不折叠", async () => {
    mockBodyHeight(40);
    stubDescription("<p>短描述</p>");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    const view = document.querySelector(".issue-description-view")!;
    expect(view.getAttribute("data-collapsed")).toBe("false");
    expect(view.classList.contains("is-collapsed")).toBe(false);
    expect(view.classList.contains("is-collapsible")).toBe(false);
    expect(screen.queryByRole("button", { name: "展开全部" })).toBeNull();
    expect(screen.queryByRole("button", { name: "收起" })).toBeNull();
  });

  it("长描述：默认折叠，点击展开全部后可收起", async () => {
    mockBodyHeight(900);
    stubDescription("<p>很长的描述</p><p>第二段</p>");
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    const view = document.querySelector(".issue-description-view")!;
    expect(view.getAttribute("data-collapsed")).toBe("true");
    expect(view.classList.contains("is-collapsed")).toBe(true);
    expect(view.classList.contains("is-collapsible")).toBe(true);

    const toggle = screen.getByRole("button", { name: "展开全部" });
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    fireEvent.click(toggle);
    expect(view.getAttribute("data-collapsed")).toBe("false");
    expect(view.classList.contains("is-collapsed")).toBe(false);
    const collapse = screen.getByRole("button", { name: "收起" });
    expect(collapse).toHaveAttribute("aria-expanded", "true");
    fireEvent.click(collapse);
    expect(view.classList.contains("is-collapsed")).toBe(true);
    expect(screen.getByRole("button", { name: "展开全部" })).toBeInTheDocument();
  });
});
