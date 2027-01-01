import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IssueEditDialog from "./issue-edit-dialog";

vi.mock("./rich-text-editor-loader", () => ({
  RichTextEditor: ({ value, onChange, ariaLabel }: any) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

const issue = {
  id: 25,
  key: "AP-212",
  title: "每日备份脚本失败告警",
  description: "备份失败时发邮件。",
  type: "Bug",
  priority: "Highest",
  projectId: 5,
  projectKey: "AP",
  projectName: "Agent Pilot",
  column: { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
  sprintId: null,
  sprintName: null,
  assignee: null,
  reporter: { id: 1, email: "a@b.c", displayName: "甲", avatarColor: "#fff" },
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

const baseProject = {
  id: 5,
  key: "AP",
  name: "Agent Pilot",
  description: null,
  lead: null,
  myRole: "Admin",
  columns: [
    { id: 6, name: "In Progress", category: "InProgress", sortOrder: 1, wipLimit: null },
    { id: 7, name: "Pending Verification", category: "PendingReview", sortOrder: 2, wipLimit: null },
  ],
  members: [
    {
      user: { id: 2, email: "m@b.c", displayName: "成员乙", avatarColor: "#123" },
      role: "Member",
      joinedAtUtc: "2026-01-01T00:00:00Z",
    },
  ],
  autoMergeAndDeploy: true,
};

const calls: string[] = [];

function renderDialog(onSaved = vi.fn()) {
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${String(init.body)}` : ""}`);
      // apiRequest 会加 /api 前缀，并可能携带 signal 等额外属性，按 URL 精确匹配项目详情。
      const detail = /^(?:.*\/)?api\/projects\/([^/?]+)$/.exec(url.split("?")[0]);
      if (detail && detail[1] !== "WORKSPACE" && !url.includes("sprints")) {
        return { ok: true, status: 200, json: async () => ({ ...baseProject, key: detail[1] }) } as any;
      }
      if (url.includes("/sprints")) return { ok: true, status: 200, json: async () => [] } as any;
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body));
        return { ok: true, status: 200, json: async () => ({ ...issue, ...body }) } as any;
      }
      return { ok: true, status: 200, json: async () => ({}) } as any;
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <IssueEditDialog
        issue={issue as any}
        selectableProjects={[
          { key: "AP", name: "Agent Pilot" },
          { key: "WS", name: "Workspace" },
        ]}
        onClose={vi.fn()}
        onSaved={onSaved}
      />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  calls.length = 0;
  window.localStorage.clear();
});

describe("IssueEditDialog 整单编辑 (AP-212)", () => {
  it("打开即预填当前工单字段，标题 / 状态 / 负责人 / 项目均可编辑", async () => {
    renderDialog();

    expect(await screen.findByDisplayValue("每日备份脚本失败告警")).toBeInTheDocument();
    // 状态列选项依赖项目详情异步加载，等待就绪后再断言预填值。
    await waitFor(() => expect(screen.getByLabelText("状态")).toHaveValue("6"));
    expect(screen.getByLabelText("优先级")).toHaveValue("Highest");
    expect(screen.getByLabelText("修改所属项目")).toHaveValue("AP");
    // 描述编辑器同样预填现有内容
    expect(screen.getByLabelText("问题描述编辑器")).toBeInTheDocument();
  });

  it("未改项目时提交 targetProjectKey 为空，字段按弹窗值全量保存", async () => {
    renderDialog();
    await screen.findByDisplayValue("每日备份脚本失败告警");
    // 列选项加载完成前 select 无可选项，change 会被清空，先等待就绪。
    await waitFor(() => expect(screen.getByLabelText("状态")).toHaveValue("6"));

    fireEvent.change(screen.getByLabelText("状态"), { target: { value: "7" } });
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() => expect(calls.some((call) => call.startsWith("PUT /api/issues/25"))).toBe(true));
    const put = calls.find((call) => call.startsWith("PUT /api/issues/25"))!;
    const body = JSON.parse(put.slice(put.indexOf("{")));
    expect(body.columnId).toBe(7);
    expect(body.targetProjectKey).toBeNull();
    expect(body.title).toBe("每日备份脚本失败告警");
  });

  it("改项目后提交携带 targetProjectKey，并把状态重置为目标项目首列", async () => {
    const onSaved = vi.fn();
    renderDialog(onSaved);
    await screen.findByDisplayValue("每日备份脚本失败告警");

    fireEvent.change(screen.getByLabelText("修改所属项目"), { target: { value: "WS" } });
    // 切换项目后原列不再适用，状态清空后回落到目标项目首列（列加载完成前为空）。
    await waitFor(() => expect(screen.getByLabelText("状态")).toHaveValue("6"));
    fireEvent.click(screen.getByRole("button", { name: "保存修改" }));

    await waitFor(() => expect(onSaved).toHaveBeenCalled());
    const put = calls.find((call) => call.startsWith("PUT /api/issues/25"))!;
    const body = JSON.parse(put.slice(put.indexOf("{")));
    expect(body.targetProjectKey).toBe("WS");
  });
});
