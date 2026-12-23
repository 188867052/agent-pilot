import { render, screen, fireEvent, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import SettingsPage from "./SettingsPage";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";

const calls: string[] = [];
let putBody: Record<string, unknown> | null = null;

function renderSettings() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <ConfirmProvider>
        <AuthContext.Provider
          value={{ isAuthenticated: true, accountEmail: "agent@sso.com", user: null, signIn: vi.fn(), signOut: vi.fn() }}
        >
          <MemoryRouter initialEntries={["/p/AP/settings"]}>
            <Routes>
              <Route path="/p/:projectKey/settings" element={<SettingsPage />} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </ConfirmProvider>
    </QueryClientProvider>
  );
}

describe("AP-72 项目描述富文本", () => {
  beforeEach(() => {
    calls.length = 0;
    putBody = null;
    vi.stubGlobal("fetch", vi.fn(async (url: string, options?: RequestInit) => {
      calls.push(`${options?.method ?? "GET"} ${url}`);
      if (options?.method === "PUT") putBody = JSON.parse(String(options.body));
      if (String(url).includes("/api/projects/AP")) {
        return {
          ok: true, status: 200,
          json: async () => ({
            id: 5, key: "AP", name: "Agent Pilot", description: "<p>富文本描述</p>",
            myRole: "Admin", columns: [], members: [], autoMergeAndDeploy: true
          })
        };
      }
      return { ok: false, status: 404, json: async () => ({ message: "not found" }) };
    }));
  });

  it("设置页项目描述使用富文本编辑器并保存 HTML", async () => {
    renderSettings();
    expect(await screen.findByLabelText("项目描述编辑器")).toBeInTheDocument();
    const basicPanel = (await screen.findByRole("heading", { name: "基本信息" })).closest("section")!;
    expect(await within(basicPanel).findByRole("button", { name: "保存" })).toBeInTheDocument();
    expect(document.querySelector(".settings-page .rich-editor")).not.toBeNull();
    fireEvent.click(within(basicPanel).getByRole("button", { name: "保存" }));
    await vi.waitFor(() => expect(calls).toContain("PUT /api/projects/AP"));
    expect(putBody?.description).toContain("<p>");
  });

  it("AP-75: 自动执行 checkbox 默认勾选，关闭后保存 autoMergeAndDeploy=false", async () => {
    renderSettings();
    const autoPanel = (await screen.findByRole("heading", { name: "自动执行" })).closest("section")!;
    expect(await within(autoPanel).findByRole("button", { name: "保存" })).toBeInTheDocument();
    const checkbox = screen.getByRole("checkbox", { name: "自动 merge 代码并部署" });
    expect((checkbox as HTMLInputElement).checked).toBe(true);
    fireEvent.click(checkbox);
    expect((checkbox as HTMLInputElement).checked).toBe(false);
    fireEvent.click(within(autoPanel).getByRole("button", { name: "保存" }));
    await vi.waitFor(() => expect(calls.filter((call) => call === "PUT /api/projects/AP").length).toBeGreaterThanOrEqual(1));
    expect(putBody?.autoMergeAndDeploy).toBe(false);
  });
});
