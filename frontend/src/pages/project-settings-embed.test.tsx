import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter, Route, Routes } from "react-router-dom";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import { ConfirmProvider } from "../components/confirm-provider";
import GlobalSettingsPage from "./GlobalSettingsPage";

const calls: string[] = [];

function makeProjects(defaultReleaseEnvironment: string | null) {
  return [
    {
      id: 1,
      key: "AP",
      name: "Agent Pilot",
      description: null,
      lead: null,
      issueCount: 10,
      openIssueCount: 4,
      todoCount: 1,
      inProgressCount: 3,
      doneCount: 1,
      closeCount: 5,
      memberCount: 2,
      myRole: "Admin",
      autoMergeAndDeploy: true,
      defaultReleaseEnvironment,
    },
    {
      id: 2,
      key: "QUANT",
      name: "Quant Hub",
      description: null,
      lead: null,
      issueCount: 3,
      openIssueCount: 1,
      todoCount: 1,
      inProgressCount: 0,
      doneCount: 0,
      closeCount: 2,
      memberCount: 1,
      myRole: "Viewer",
      autoMergeAndDeploy: false,
      defaultReleaseEnvironment: null,
    },
  ];
}

let storedEnvironment: string | null = "生产环境";
let lastPutBody: Record<string, unknown> | null = null;

function renderAt(path: string, element: React.ReactNode) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <ConfirmProvider>
      <QueryClientProvider client={queryClient}>
        <AuthContext.Provider
          value={{
            isAuthenticated: true,
            accountEmail: "agent@sso.com",
            user: null,
            signIn: vi.fn(),
            signOut: vi.fn(),
          }}
        >
          <MemoryRouter initialEntries={[path]}>
            <Routes>
              <Route path="/settings" element={element} />
              <Route path="/:projectKey/settings" element={<p>should-not-navigate</p>} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </QueryClientProvider>
    </ConfirmProvider>,
  );
}

describe("AP-264 项目设置内嵌与默认 release 环境", () => {
  beforeEach(() => {
    calls.length = 0;
    storedEnvironment = "生产环境";
    lastPutBody = null;
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: string, init?: RequestInit) => {
        const url = String(input);
        calls.push(`${init?.method ?? "GET"} ${url}${init?.body ? ` ${String(init.body)}` : ""}`);
        if (url.endsWith("/api/ui-settings")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/api/system-variables")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/api/projects/AP/members")) {
          return { ok: true, status: 200, json: async () => [] };
        }
        if (url.includes("/api/projects/AP") && init?.method === "PUT") {
          lastPutBody = JSON.parse(String(init.body));
          if (typeof lastPutBody?.defaultReleaseEnvironment === "string") {
            storedEnvironment = lastPutBody.defaultReleaseEnvironment.trim() || null;
          }
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 1,
              key: "AP",
              name: "Agent Pilot",
              description: null,
              lead: null,
              myRole: "Admin",
              columns: [],
              members: [],
              autoMergeAndDeploy: true,
              defaultReleaseEnvironment: storedEnvironment,
            }),
          };
        }
        if (url.includes("/api/projects/AP")) {
          return {
            ok: true,
            status: 200,
            json: async () => ({
              id: 1,
              key: "AP",
              name: "Agent Pilot",
              description: null,
              lead: null,
              myRole: "Admin",
              columns: [],
              members: [],
              autoMergeAndDeploy: true,
              defaultReleaseEnvironment: storedEnvironment,
            }),
          };
        }
        if (url.endsWith("/api/projects")) {
          return { ok: true, status: 200, json: async () => makeProjects(storedEnvironment) };
        }
        return { ok: true, status: 200, json: async () => [] };
      }),
    );
  });

  it("项目设置总览展示默认 release 环境，点击「项目设置」在当前页签内展开完整设置而不跳转页面", async () => {
    const { container } = renderAt("/settings", <GlobalSettingsPage />);
    fireEvent.click(screen.getByRole("tab", { name: "项目设置" }));
    const table = await screen.findByRole("table", { name: "全局项目设置" });
    expect(within(table).getByText("默认 release 环境")).toBeInTheDocument();
    expect(await within(table).findByText("生产环境")).toBeInTheDocument();
    expect(within(table).getAllByText("未设置").length).toBe(1);
    expect(container.querySelector("#settings-project-detail")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "AP 项目设置" }));

    const region = await screen.findByRole("region", { name: "AP 项目设置" });
    expect(await within(region).findByRole("heading", { name: "基本信息" })).toBeInTheDocument();
    expect(within(region).getByRole("heading", { name: "默认 release 环境" })).toBeInTheDocument();
    expect(within(region).getByRole("heading", { name: "工作流列" })).toBeInTheDocument();
    expect(await within(region).findByRole("heading", { name: "项目成员" })).toBeInTheDocument();
    // 仍停留在 /settings 页面（没有跳转到独立的 /AP/settings 页面）
    expect(screen.getByRole("heading", { name: "项目设置" })).toBeInTheDocument();
    expect(screen.queryByText("should-not-navigate")).toBeNull();
    // 再次点击「收起项目设置」折叠内嵌面板
    fireEvent.click(screen.getByRole("button", { name: "AP 项目设置" }));
    await waitFor(() => expect(container.querySelector("#settings-project-detail")).toBeNull());
  });

  it("在内嵌项目设置中修改默认 release 环境并保存，PUT 提交新值且表格刷新", async () => {
    const { container } = renderAt("/settings?tab=projects&project=AP", <GlobalSettingsPage />);
    const region = await screen.findByRole("region", { name: "AP 项目设置" });
    const environmentInput = (await within(region).findByPlaceholderText(/留空表示未设置/)) as HTMLInputElement;
    await waitFor(() => expect(environmentInput.value).toBe("生产环境"));
    const environmentPanel = environmentInput.closest("section")!;
    const saveButton = within(environmentPanel).getByRole("button", { name: "保存" }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    fireEvent.change(environmentInput, { target: { value: "测试环境" } });
    expect(saveButton.disabled).toBe(false);
    fireEvent.click(saveButton);

    await waitFor(() => expect(lastPutBody?.defaultReleaseEnvironment).toBe("测试环境"));
    expect(await within(region).findByText("默认 release 环境已保存")).toBeInTheDocument();
    const table = screen.getByRole("table", { name: "全局项目设置" });
    await waitFor(() => expect(within(table).getByText("测试环境")).toBeInTheDocument());
    expect(container.querySelector("#settings-project-detail")).not.toBeNull();
  });
});
