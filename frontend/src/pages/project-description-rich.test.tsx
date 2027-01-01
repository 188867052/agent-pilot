import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import SettingsPage from "./SettingsPage";

const calls: string[] = [];
let putBody: Record<string, unknown> | null = null;
// 模拟服务端已持久化的自动执行值：PUT 成功后按提交值变化，刷新读回才与真实后端一致。
let storedAutoMerge = true;

function renderSettings() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfirmProvider>
        <AuthContext.Provider
          value={{
            isAuthenticated: true,
            accountEmail: "agent@sso.com",
            user: null,
            signIn: vi.fn(),
            signOut: vi.fn(),
          }}
        >
          <MemoryRouter initialEntries={["/AP/settings"]}>
            <Routes>
              <Route path="/:projectKey/settings" element={<SettingsPage />} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </ConfirmProvider>
    </QueryClientProvider>,
  );
}

describe("AP-72 项目描述富文本", () => {
  beforeEach(() => {
    calls.length = 0;
    putBody = null;
    storedAutoMerge = true;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string, options?: RequestInit) => {
        calls.push(`${options?.method ?? "GET"} ${url}`);
        if (options?.method === "PUT") {
          putBody = JSON.parse(String(options.body));
          if (typeof putBody?.autoMergeAndDeploy === "boolean") storedAutoMerge = putBody.autoMergeAndDeploy;
        }
        if (String(url).includes("/api/projects/AP/members")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (String(url).includes("/api/projects/AP")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 5,
              key: "AP",
              name: "Agent Pilot",
              description: "<p>富文本描述</p>",
              myRole: "Admin",
              columns: [],
              members: [],
              autoMergeAndDeploy: storedAutoMerge,
            }),
          };
        }
        return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
      }),
    );
  });

  it("设置页项目描述使用富文本编辑器并保存 HTML", async () => {
    renderSettings();
    // AP-330：富文本编辑器改为按需加载（React.lazy），首次渲染异步完成，放宽等待时间。
    expect(await screen.findByLabelText("项目描述编辑器", {}, { timeout: 5000 })).toBeInTheDocument();
    const basicPanel = (await screen.findByRole("heading", { name: "基本信息" })).closest("section")!;
    expect(await within(basicPanel).findByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(document.querySelector(".settings-page .rich-editor")).not.toBeNull();
    fireEvent.click(within(basicPanel).getByRole("button", { name: "保存" }));
    await vi.waitFor(() => expect(calls).toContain("PUT /api/projects/AP"));
    expect(putBody?.description).toContain("<p>");
  });

  it("AP-75/AP-193: 自动执行卡片无「保存」按钮，取消勾选即自动保存 autoMergeAndDeploy=false", async () => {
    renderSettings();
    // 等项目详情加载完成后开关才可交互（加载期间为禁用态）
    expect(await screen.findByDisplayValue("Agent Pilot")).toBeInTheDocument();
    const autoPanel = (await screen.findByRole("heading", { name: "自动执行" })).closest("section")!;
    // AP-193: 卡片内不再有保存按钮（基本信息卡片的保存按钮保留）
    expect(within(autoPanel).queryByRole("button", { name: "保存" })).toBeNull();
    const checkbox = screen.getByRole("checkbox", { name: "自动 merge 代码并部署" }) as HTMLInputElement;
    expect(checkbox.checked).toBe(true);
    expect(checkbox.disabled).toBe(false);
    fireEvent.click(checkbox);
    await vi.waitFor(() =>
      expect(calls.filter((call) => call === "PUT /api/projects/AP").length).toBeGreaterThanOrEqual(1),
    );
    expect((screen.getByRole("checkbox", { name: "自动 merge 代码并部署" }) as HTMLInputElement).checked).toBe(false);
    expect(putBody?.autoMergeAndDeploy).toBe(false);
    expect(putBody?.name).toBe("Agent Pilot");
    expect(await screen.findByText("自动执行设置已保存")).toBeInTheDocument();
  });

  it("AP-193: 自动保存提交服务端名称而非未保存的输入框草稿", async () => {
    renderSettings();
    expect(await screen.findByDisplayValue("Agent Pilot")).toBeInTheDocument();
    // 先在基本信息里改名称但不点保存，再切换自动执行开关
    fireEvent.change(screen.getByRole("textbox", { name: /项目名称/ }), { target: { value: "未保存的新名称" } });
    fireEvent.click(screen.getByRole("checkbox", { name: "自动 merge 代码并部署" }));
    await vi.waitFor(() => expect(putBody).not.toBeNull());
    expect(putBody?.name).toBe("Agent Pilot");
    expect(putBody?.autoMergeAndDeploy).toBe(false);
  });
});
