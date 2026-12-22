import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IssuePage from "./IssuePage";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";

const detail = {
  id: 25,
  key: "WORKSPACE-38",
  title: "每日备份脚本失败告警",
  description: "备份失败时发邮件并写入告警表。",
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
  comments: [],
  attachments: []
};

function renderIssue(path = "/p/issues/WORKSPACE-38") {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: "admin@jira.local", user: null, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/p/issues/:issueKey" element={<IssuePage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>
  );
}

describe("IssuePage 扁平 key 路由", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === "PUT" && url.includes("/issues/25")) {
        const body = JSON.parse(String(options.body));
        return { ok: true, status: 200, json: async () => ({ ...detail, title: body.title }) };
      }
      if (url.includes("/issues/key/WORKSPACE-38")) {
        return { ok: true, status: 200, json: async () => detail };
      }
      if (url.includes("/projects/WORKSPACE/sprints")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (url.includes("/projects/WORKSPACE")) {
        return { ok: true, status: 200, json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("按 issue key 请求详情并展示标题", async () => {
    renderIssue();
    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("/issues/key/WORKSPACE-38"))).toBe(true);
    expect(urls.some((url) => url.includes("/issues/25?"))).toBe(false);
  });

  it("非法 key 显示问题不存在且不请求详情", async () => {
    renderIssue("/p/issues/garbage");
    expect(await screen.findByText("问题不存在")).toBeInTheDocument();
    const urls = vi.mocked(fetch).mock.calls.map((call) => String(call[0]));
    expect(urls.some((url) => url.includes("/issues/key/"))).toBe(false);
  });
});

describe("IssuePage 标题失焦自动保存", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
      if (options?.method === "PUT" && url.includes("/issues/25")) {
        const body = JSON.parse(String(options.body));
        return { ok: true, status: 200, json: async () => ({ ...detail, title: body.title }) };
      }
      if (url.includes("/issues/key/WORKSPACE-38")) {
        return { ok: true, status: 200, json: async () => detail };
      }
      if (url.includes("/projects/WORKSPACE/sprints")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (url.includes("/projects/WORKSPACE")) {
        return { ok: true, status: 200, json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  const puts = () =>
    vi.mocked(fetch).mock.calls.filter(
      (call) => String(call[0]).includes("/issues/25") && (call[1] as RequestInit | undefined)?.method === "PUT"
    );

  it("标题变更后失焦会提交保存，并显示已自动保存", async () => {
    renderIssue();
    const input = await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.change(input, { target: { value: "新的标题" } });
    fireEvent.blur(input);
    await waitFor(() => expect(puts().length).toBe(1));
    const body = JSON.parse(String(puts()[0][1]?.body));
    expect(body.title).toBe("新的标题");
    expect(await screen.findByText("已自动保存")).toBeInTheDocument();
  });

  it("标题未变更时失焦不提交保存", async () => {
    renderIssue();
    const input = await screen.findByDisplayValue("每日备份脚本失败告警");
    fireEvent.focus(input);
    fireEvent.blur(input);
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(puts().length).toBe(0);
  });
});

describe("IssuePage 复制标题按钮", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
      if (url.includes("/issues/key/WORKSPACE-38")) {
        return { ok: true, status: 200, json: async () => detail };
      }
      if (url.includes("/projects/WORKSPACE/sprints")) {
        return { ok: true, status: 200, json: async () => [] };
      }
      if (url.includes("/projects/WORKSPACE")) {
        return { ok: true, status: 200, json: async () => ({ key: "WORKSPACE", name: "Workspace", myRole: "Admin", members: [], columns: [] }) };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("标题旁只显示图标按钮，点击后复制完整标题", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    renderIssue();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    const button = screen.getByRole("button", { name: "复制标题" });
    expect(button.textContent).toBe("");
    expect(button.querySelector("svg")).not.toBeNull();
    fireEvent.click(button);
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("每日备份脚本失败告警"));
    expect(await screen.findByText("已复制")).toBeInTheDocument();
  });
});
