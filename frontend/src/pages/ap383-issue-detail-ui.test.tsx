import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import { RelatedIssues } from "../components/related-issues";
import IssuePage from "./IssuePage";

const detail = {
  id: 25,
  key: "AP-383",
  title: "issue详情页UI调整",
  description: "<p>描述内容</p>",
  documentationUrl: "http://117.62.207.234:8085/doc/301",
  requirementDocument: "本工单需求文档正文",
  type: "Task",
  priority: "Medium",
  projectId: 5,
  projectKey: "AP",
  projectName: "Agent Pilot",
  column: { id: 15, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
  sprintId: null,
  sprintName: null,
  assignee: null,
  reporter: { id: 1, email: "admin@jira.local", displayName: "陈晓", avatarColor: "#2563eb" },
  storyPoints: null,
  dueDate: null,
  createdAtUtc: "2026-12-01T00:00:00Z",
  updatedAtUtc: "2027-01-01T00:00:00Z",
  completedAtUtc: null,
  rank: 0,
  autoExecute: true,
  comments: [],
  attachments: [
    {
      id: 1377,
      fileName: "image.png",
      contentType: "image/png",
      sizeBytes: 27811,
      uploader: { id: 1, email: "admin@jira.local", displayName: "管理员", avatarColor: "#dc2626" },
      createdAtUtc: "2027-01-01T07:24:32Z",
    },
  ],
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
          <MemoryRouter initialEntries={["/issues/AP-383"]}>
            <Routes>
              <Route path="/issues/:issueKey" element={<IssuePage />} />
            </Routes>
          </MemoryRouter>
        </ConfirmProvider>
      </AuthContext.Provider>
    </QueryClientProvider>,
  );
}

describe("AP-383 issue 详情页 UI 调整", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        if (options?.method === "PUT" && url.includes("/issues/25")) {
          const body = JSON.parse(String(options.body));
          return { ok: true, status: 200, json: async () => ({ ...detail, documentationUrl: body.documentationUrl }) };
        }
        if (url.includes("/issues/key/AP-383")) {
          return { ok: true, status: 200, json: async () => detail };
        }
        if (url.includes("/projects/AP/sprints")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/projects/AP")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              key: "AP",
              name: "Agent Pilot",
              documentationUrl: "https://117.62.207.234:8482/issues/AP-345",
              myRole: "Admin",
              members: [],
              columns: [],
            }),
          };
        }
        if (url.includes("/issues/25/related")) {
          return { ok: true, status: 200, json: async () => ({ items: [], total: 0, page: 1, pageSize: 10 }) };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("需求文档区块：仅保留需求/总结文档链接一行（图标标签 + textbox + 框内图标编辑按钮与 tooltip）", async () => {
    renderIssue();
    const issueLinkInput = (await screen.findByRole("textbox", { name: "需求/总结文档链接" })) as HTMLInputElement;
    // 管理员 2027-01-01 追加：只显示需求/总结文档链接这一行，其他（正文、项目文档行、区块标题）都去掉。
    expect(screen.queryByText("本工单需求文档正文")).not.toBeInTheDocument();
    expect(screen.queryByText("暂无需求文档")).not.toBeInTheDocument();
    expect(screen.queryByText("需求文档")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "添加需求文档" })).not.toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "项目文档" })).not.toBeInTheDocument();
    expect(issueLinkInput.value).toBe("http://117.62.207.234:8085/doc/301");
    expect(issueLinkInput.readOnly).toBe(true);
    expect(
      screen.getByLabelText("需求/总结文档链接", { selector: ".issue-doc-link-label" }).getAttribute("title"),
    ).toBe("需求/总结文档链接");
    const clearButton = screen.getByRole("button", { name: "清除需求/总结文档链接内容" });
    expect(clearButton.textContent).toBe("×");
    expect(clearButton.getAttribute("title")).toBe("清除需求/总结文档链接内容");
    expect(clearButton.closest(".issue-doc-link-box")).not.toBeNull();
    const editButton = screen.getByRole("button", { name: "编辑需求/总结文档链接" });
    expect(editButton.getAttribute("title")).toBe("编辑需求/总结文档链接");
    expect(editButton.closest(".issue-doc-link-box")).toBeNull();
    expect(screen.queryByRole("button", { name: "保存需求/总结文档链接" })).not.toBeInTheDocument();
  });

  it("点击框外铅笔图标进入编辑，焦点离开自动保存且只提交 documentationUrl", async () => {
    renderIssue();
    fireEvent.click(await screen.findByRole("button", { name: "编辑需求/总结文档链接" }));
    const input = screen.getByRole("textbox", { name: "需求/总结文档链接" }) as HTMLInputElement;
    expect(input.readOnly).toBe(false);
    fireEvent.change(input, { target: { value: "https://example.com/ap383-doc" } });
    fireEvent.blur(input);
    await waitFor(() => {
      const put = vi
        .mocked(fetch)
        .mock.calls.find((call) => String(call[0]).includes("/issues/25") && call[1]?.method === "PUT");
      expect(put).toBeDefined();
      expect(Object.keys(JSON.parse(String(put![1]?.body)))).toEqual(["documentationUrl"]);
      expect(JSON.parse(String(put![1]?.body)).documentationUrl).toBe("https://example.com/ap383-doc");
    });
    await waitFor(() => expect(input.readOnly).toBe(true));
  });

  it("叉（×）清除链接内容并只提交 documentationUrl=null", async () => {
    renderIssue();
    await screen.findByRole("textbox", { name: "需求/总结文档链接" });
    fireEvent.click(screen.getByRole("button", { name: "清除需求/总结文档链接内容" }));
    await waitFor(() => {
      const put = vi
        .mocked(fetch)
        .mock.calls.find((call) => String(call[0]).includes("/issues/25") && call[1]?.method === "PUT");
      expect(put).toBeDefined();
      expect(Object.keys(JSON.parse(String(put![1]?.body)))).toEqual(["documentationUrl"]);
      expect(JSON.parse(String(put![1]?.body)).documentationUrl).toBeNull();
    });
  });

  it("上传附件入口在「附件 · N」标题后，仅为图标并带 tooltip", async () => {
    renderIssue();
    const heading = await screen.findByRole("heading", { name: "附件 · 1" });
    const section = heading.closest(".issue-attachments-section");
    const upload = section?.querySelector(".section-heading .upload-icon-button");
    expect(upload).not.toBeNull();
    expect(upload?.getAttribute("title")).toBe("上传附件（≤ 10 MB）");
    expect(upload?.textContent).toBe("＋");
    // 旧的列表底部文字按钮不再存在
    expect(screen.queryByText("+ 上传附件（≤ 10 MB）")).not.toBeInTheDocument();
  });
});

describe("AP-383 相关工单添加入口", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ items: [], total: 0, page: 1, pageSize: 10 }),
      })),
    );
  });

  it("添加相关工单按钮只显示加号图标，保留可访问名与 tooltip", () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <RelatedIssues issueId={25} canWrite />
      </QueryClientProvider>,
    );
    const button = screen.getByRole("button", { name: "添加相关工单" });
    expect(button.textContent).toBe("＋");
    expect(button.getAttribute("title")).toBe("添加相关工单");
    fireEvent.click(button);
  });
});
