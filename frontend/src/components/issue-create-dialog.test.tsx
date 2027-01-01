import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import IssueCreateDialog from "./issue-create-dialog";

vi.mock("./rich-text-editor-loader", () => ({
  RichTextEditor: ({ value, onChange, ariaLabel }: any) => (
    <textarea aria-label={ariaLabel} value={value} onChange={(event) => onChange(event.target.value)} />
  ),
}));

const columns = [{ id: 10, name: "Draft", category: "Draft", sortOrder: 0, wipLimit: null }];

const calls: string[] = [];

function renderDialog(autoMergeAndDeploy: boolean) {
  const project = {
    id: 1,
    key: "PR",
    name: "Playwright",
    description: null,
    lead: null,
    myRole: "Admin",
    columns,
    members: [],
    autoMergeAndDeploy,
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: string, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${String(init.body)}` : ""}`);
      if (url.endsWith("/api/projects/PR")) {
        return { ok: true, status: 200, json: async () => project } as any;
      }
      if (url.endsWith("/api/projects/PR/issues")) {
        return { ok: true, status: 201, json: async () => ({ id: 99, key: "PR-1" }) } as any;
      }
      return { ok: true, status: 200, json: async () => ({}) } as any;
    }),
  );
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <IssueCreateDialog projectKey="PR" columns={columns as any} sprints={[]} members={[]} onClose={vi.fn()} />
    </QueryClientProvider>,
  );
}

function createdPayload() {
  const call = calls.find((item) => item.startsWith("POST") && item.includes("/api/projects/PR/issues"));
  return call ? JSON.parse(call.slice(call.indexOf("{")).trim()) : null;
}

beforeEach(() => {
  calls.length = 0;
  window.localStorage.clear();
});

describe("IssueCreateDialog 自动执行默认值 (AP-177)", () => {
  it("项目关闭自动 merge 并部署时，新建问题默认不勾选，并在创建时提交 autoExecute=false", async () => {
    renderDialog(false);

    const checkbox = await screen.findByRole("checkbox", { name: /自动 merge 代码并部署/ });
    await waitFor(() => expect(checkbox).not.toBeChecked());

    fireEvent.change(screen.getByPlaceholderText("例如：看板卡片支持右键快捷操作"), {
      target: { value: "AP-177 关闭自动执行项目新建问题" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建问题" }));

    await waitFor(() => expect(createdPayload()).not.toBeNull());
    expect(createdPayload().autoExecute).toBe(false);
  });

  it("项目开启自动 merge 并部署时默认勾选，用户取消勾选后按取消值创建", async () => {
    renderDialog(true);

    const checkbox = await screen.findByRole("checkbox", { name: /自动 merge 代码并部署/ });
    await waitFor(() => expect(checkbox).toBeChecked());

    fireEvent.click(checkbox);
    expect(checkbox).not.toBeChecked();

    fireEvent.change(screen.getByPlaceholderText("例如：看板卡片支持右键快捷操作"), {
      target: { value: "AP-177 开启自动执行项目新建问题" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建问题" }));

    await waitFor(() => expect(createdPayload()).not.toBeNull());
    expect(createdPayload().autoExecute).toBe(false);
  });

  it("项目开启自动 merge 并部署时，创建提交 autoExecute=true", async () => {
    renderDialog(true);

    const checkbox = await screen.findByRole("checkbox", { name: /自动 merge 代码并部署/ });
    await waitFor(() => expect(checkbox).toBeChecked());

    fireEvent.change(screen.getByPlaceholderText("例如：看板卡片支持右键快捷操作"), {
      target: { value: "AP-177 默认自动执行" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建问题" }));

    await waitFor(() => expect(createdPayload()).not.toBeNull());
    expect(createdPayload().autoExecute).toBe(true);
  });
});
