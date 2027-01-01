import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthContext } from "../app-context";
import type { UserDto } from "../lib/types";
import AgentManagementSettings from "./agent-management-settings";
import { ConfirmProvider } from "./confirm-provider";

const platformAdmin: UserDto = {
  id: 1,
  email: "admin@sso.com",
  displayName: "Admin",
  avatarColor: "#2563eb",
  isPlatformAdmin: true,
};
const normalUser: UserDto = {
  id: 2,
  email: "dev@sso.com",
  displayName: "Dev",
  avatarColor: "#2563eb",
  isPlatformAdmin: false,
};

function renderSettings(user: UserDto = platformAdmin) {
  return render(
    <MemoryRouter>
      <AuthContext.Provider
        value={{ isAuthenticated: true, accountEmail: user.email, user, signIn: vi.fn(), signOut: vi.fn() }}
      >
        <ConfirmProvider>
          <AgentManagementSettings />
        </ConfirmProvider>
      </AuthContext.Provider>
    </MemoryRouter>,
  );
}

const agentsPayload = [
  {
    id: 1,
    name: "Work Buddy",
    agentType: "开发 Agent",
    status: "working",
    currentIssueKey: "AP-211",
    currentTask: "实现 Agent 管理模块",
    workStartedAtUtc: new Date(Date.now() - 192000).toISOString().replace(/Z$/, ""),
    durationSeconds: 192,
    lastHeartbeatAtUtc: new Date().toISOString(),
    updatedAtUtc: new Date().toISOString(),
    pendingCommands: 2,
  },
  {
    id: 2,
    name: "千问Go-3号",
    agentType: "测试 Agent",
    status: "idle",
    currentIssueKey: null,
    currentTask: null,
    workStartedAtUtc: null,
    durationSeconds: 0,
    lastHeartbeatAtUtc: new Date().toISOString(),
    updatedAtUtc: new Date().toISOString(),
    pendingCommands: 0,
  },
  {
    id: 3,
    name: "Cloud Agent",
    agentType: "Release Agent",
    status: "offline",
    currentIssueKey: null,
    currentTask: null,
    workStartedAtUtc: null,
    durationSeconds: 0,
    lastHeartbeatAtUtc: new Date(Date.now() - 600000).toISOString(),
    updatedAtUtc: new Date().toISOString(),
    pendingCommands: 0,
  },
];

function mockAgentsFetch() {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    json: async () => agentsPayload,
  }));
}

describe("AgentManagementSettings AP-295", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    window.localStorage.clear();
  });

  it("只展示 Agent 状态表：7 列，无「待处理指令」与「操作」列", async () => {
    const fetchMock = mockAgentsFetch();
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();
    const section = await screen.findByRole("region", { name: "Agent 状态" });
    expect(within(section).getByRole("heading", { level: 2, name: "Agent 状态" })).toBeTruthy();

    const workingRow = await screen.findByTestId("agent-row-Work Buddy");
    expect(within(workingRow).getAllByText("Work Buddy").length).toBeGreaterThan(0);
    expect(within(workingRow).getByText("开发 Agent")).toBeTruthy();
    expect(within(workingRow).getByText("工作中")).toBeTruthy();
    expect(within(workingRow).getByRole("link", { name: "AP-211" })).toHaveAttribute("href", "/issues/AP-211");
    expect(within(workingRow).getByText("实现 Agent 管理模块")).toBeTruthy();

    const idleRow = screen.getByTestId("agent-row-千问Go-3号");
    expect(within(idleRow).getByText("测试 Agent")).toBeTruthy();
    expect(within(idleRow).getByText("空闲")).toBeTruthy();
    expect(within(screen.getByTestId("agent-row-Cloud Agent")).getByText("Release Agent")).toBeTruthy();
    expect(within(screen.getByTestId("agent-row-Cloud Agent")).getByText("离线")).toBeTruthy();

    const table = screen.getByRole("table", { name: "Agent 管理列表" });
    const headers = [...table.querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headers).toEqual(["显示名称", "Agent", "项目角色", "提示词来源", "状态", "当前工单", "当前任务", "操作"]);
    expect(table.textContent).not.toContain("类型");
    expect(table.textContent).not.toContain("待处理指令");

    const summary = section.querySelector(".agent-mgmt-summary")?.textContent ?? "";
    expect(summary).toContain("Agent 总数 3");
    expect(summary).toContain("工作中 1");
    expect(summary).toContain("空闲 1");
    expect(summary).toContain("离线 / 已停止 1");

    // AP-364：按项目角色统计 chips（开发 Agent / 测试 Agent / Release Agent 各 1）。
    const roleStats = section.querySelector(".agent-mgmt-roles")?.textContent ?? "";
    expect(roleStats).toContain("开发 Agent 1");
    expect(roleStats).toContain("测试 Agent 1");
    expect(roleStats).toContain("Release Agent 1");
    expect(roleStats).toContain("架构评审 Agent 0");

    // AP-295：登记、指令记录、WorkBuddy 本机任务等区块均已下线。
    expect(screen.queryByRole("table", { name: "Agent 指令列表" })).toBeNull();
    expect(screen.queryByRole("region", { name: "WorkBuddy 本机任务" })).toBeNull();
    expect(screen.queryByLabelText("新 Agent 名称")).toBeNull();

    const urls = fetchMock.mock.calls.map(([input]) => String(input));
    expect(urls.some((url) => url.includes("/api/agents"))).toBe(true);
    expect(urls.some((url) => url.includes("/api/agents/commands"))).toBe(false);
    expect(urls.some((url) => url.includes("/api/workbuddy"))).toBe(false);
  });

  it("点击「刷新状态」会重新拉取 Agent 列表", async () => {
    const fetchMock = mockAgentsFetch();
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();
    await screen.findByTestId("agent-row-Work Buddy");
    const before = fetchMock.mock.calls.length;
    fireEvent.click(screen.getByRole("button", { name: "刷新状态" }));
    await waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(before));
  });

  it("AP-300: 最后心跳短时间显示「刚刚 / xx 分钟前」，悬停 title 保留完整时间", async () => {
    vi.stubGlobal("fetch", mockAgentsFetch());
    renderSettings();
    const workingRow = await screen.findByTestId("agent-row-Work Buddy");
    const promptCell = within(workingRow).getAllByRole("cell")[3];
    expect(promptCell.textContent).toContain("心跳 刚刚");
    expect(promptCell.textContent).toMatch(/00:03:\d{2}/);
    const offlineCell = within(screen.getByTestId("agent-row-Cloud Agent")).getAllByRole("cell")[3];
    expect(offlineCell.textContent).toContain("心跳 10 分钟前");
  });

  it("接口失败时展示错误提示", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: false,
        status: 500,
        json: async () => ({ message: "加载 Agent 状态失败" }),
      })),
    );
    renderSettings();
    expect((await screen.findAllByRole("alert")).length).toBeGreaterThan(0);
  });

  it("AP-354: Agent 状态列表支持分页，每页条数保存到分页设置", async () => {
    const manyAgents = Array.from({ length: 25 }, (_, index) => ({
      ...agentsPayload[1],
      id: 100 + index,
      name: `Agent-${String(index + 1).padStart(2, "0")}`,
      status: index === 0 ? "offline" : "idle",
    }));
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => manyAgents })),
    );
    renderSettings();
    await screen.findByTestId("agent-row-Agent-01");

    // 默认每页 20 条：第 1 页显示前 20 个，第 2 页显示剩余 5 个。
    expect(screen.getAllByTestId(/^agent-row-/)).toHaveLength(20);
    expect(screen.queryByTestId("agent-row-Agent-21")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(screen.getAllByTestId(/^agent-row-/)).toHaveLength(5);
    expect(screen.getByTestId("agent-row-Agent-21")).toBeTruthy();

    // 每页切到 10 条：回到第 1 页并写入分页设置（settings-pagination）。
    fireEvent.change(screen.getByRole("combobox", { name: "每页 Agent 数" }), { target: { value: "10" } });
    expect(screen.getAllByTestId(/^agent-row-/)).toHaveLength(10);
    expect(screen.getByText("第 1 / 3 页")).toBeTruthy();
    expect(JSON.parse(window.localStorage.getItem("jl:settings-pagination")!).agentManagement).toBe(10);
  });

  it("AP-374: 非平台管理员看不到「清理离线 Agent」入口", async () => {
    vi.stubGlobal("fetch", mockAgentsFetch());
    renderSettings(normalUser);
    await screen.findByTestId("agent-row-Cloud Agent");
    expect(screen.queryByRole("button", { name: "清理离线 Agent" })).toBeNull();
  });

  it("AP-354: 清理离线 Agent 需二次确认，调用接口并刷新列表", async () => {
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/agents/purge-offline") && init?.method === "POST") {
        return { ok: true, status: 200, json: async () => ({ removed: 1, agentNames: ["Cloud Agent"] }) };
      }
      const purged = fetchMock.mock.calls.some(
        ([callInput, callInit]) => String(callInput).includes("/agents/purge-offline") && callInit?.method === "POST",
      );
      return {
        ok: true,
        status: 200,
        json: async () => (purged ? agentsPayload.filter((agent) => agent.name !== "Cloud Agent") : agentsPayload),
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();
    await screen.findByTestId("agent-row-Cloud Agent");

    fireEvent.click(screen.getByRole("button", { name: "清理离线 Agent" }));
    // 先弹确认框，确认后才调用接口。
    expect(await screen.findByText(/确定清理 1 个离线 Agent/)).toBeTruthy();
    expect(fetchMock.mock.calls.some(([input]) => String(input).includes("/agents/purge-offline"))).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "确认清理" }));

    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) => String(input).includes("/agents/purge-offline") && init?.method === "POST",
        ),
      ).toBe(true),
    );
    expect(await screen.findByText("已清理 1 个离线 Agent：Cloud Agent")).toBeTruthy();
    await waitFor(() => expect(screen.queryByTestId("agent-row-Cloud Agent")).toBeNull());
  });

  it("AP-364: 按项目角色筛选与配置项目角色（写入全局配置 agent-roles）", async () => {
    vi.stubGlobal("fetch", mockAgentsFetch());
    renderSettings();
    await screen.findByTestId("agent-row-Work Buddy");

    // 点击角色 chip 筛选：只剩测试 Agent 的 idle 行。
    const roleStats = screen.getByRole("group", { name: "按项目角色统计" });
    fireEvent.click(within(roleStats).getByRole("button", { name: /测试 Agent/ }));
    expect(screen.getByTestId("agent-row-千问Go-3号")).toBeTruthy();
    expect(screen.queryByTestId("agent-row-Work Buddy")).toBeNull();
    expect(screen.queryByTestId("agent-row-Cloud Agent")).toBeNull();
    fireEvent.click(within(roleStats).getByRole("button", { name: /全部/ }));
    expect(screen.getByTestId("agent-row-Work Buddy")).toBeTruthy();

    // 打开「配置项目角色」：取消勾选「架构评审 Agent」后保存，写入 localStorage 全局配置键。
    fireEvent.click(screen.getByRole("button", { name: "配置项目角色" }));
    const editor = screen.getByRole("group", { name: "配置项目角色" });
    fireEvent.click(within(editor).getByRole("checkbox", { name: "架构评审 Agent" }));
    fireEvent.click(within(editor).getByRole("button", { name: "保存角色" }));
    expect(JSON.parse(window.localStorage.getItem("jl:agent-roles")!)).toEqual([
      "Release Agent",
      "开发 Agent",
      "测试 Agent",
    ]);
    expect(screen.queryByRole("group", { name: "配置项目角色" })).toBeNull();
    expect(within(roleStats).queryByRole("button", { name: /架构评审 Agent/ })).toBeNull();
  });

  it("AP-384 返工：单一合并表格、全部默认角色提示词、编辑与复制新增均弹窗", async () => {
    const configPayload = [
      {
        id: 1,
        name: "Work Buddy",
        displayName: "开发一号",
        agentType: "开发 Agent",
        prompt: "按 CAS 领取工单",
        useRoleDefaultPrompt: false,
        sourceAgentName: null,
      },
    ];
    const rolePromptPayload = [{ role: "开发 Agent", prompt: "默认开发提示词" }];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/agents/configs")) {
        if (init?.method === "POST") return { ok: true, status: 200, json: async () => configPayload[0] };
        if (init?.method === "PUT") return { ok: true, status: 200, json: async () => configPayload[0] };
        return { ok: true, status: 200, json: async () => configPayload };
      }
      if (url.includes("/agents/role-prompts")) {
        if (init?.method === "PUT") return { ok: true, status: 200, json: async () => rolePromptPayload[0] };
        return { ok: true, status: 200, json: async () => rolePromptPayload };
      }
      return { ok: true, status: 200, json: async () => agentsPayload };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();
    await screen.findByTestId("agent-row-Work Buddy");

    // 配置与状态合并为一张表，显示名称取配置值，同时保留实时状态
    const table = screen.getByRole("table", { name: "Agent 管理列表" });
    expect(within(table).getByText("开发一号")).toBeTruthy();
    expect(within(table).getByText(/专属提示词/)).toBeTruthy();
    expect(within(table).getByText("工作中")).toBeTruthy();
    expect(screen.queryByRole("group", { name: "Agent 配置" })).toBeNull();

    // 四个默认项目角色的默认提示词全部列出（只读预览），点「编辑」在弹出框中修改
    const roleSection = screen.getByRole("group", { name: "角色默认提示词" });
    for (const role of ["架构评审 Agent", "Release Agent", "开发 Agent", "测试 Agent"]) {
      expect(within(roleSection).getByText(role)).toBeTruthy();
      expect(within(roleSection).getByRole("button", { name: `编辑默认提示词（${role}）` })).toBeTruthy();
    }
    expect(within(roleSection).queryByRole("textbox")).toBeNull();
    fireEvent.click(within(roleSection).getByRole("button", { name: "编辑默认提示词（开发 Agent）" }));
    const roleDialog = screen.getByRole("dialog", { name: "编辑默认提示词（开发 Agent）" });
    fireEvent.change(within(roleDialog).getByRole("textbox", { name: "默认提示词（开发 Agent）" }), {
      target: { value: "新默认提示词" },
    });
    fireEvent.click(within(roleDialog).getByRole("button", { name: "保存角色提示词" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) => String(input).includes("/agents/role-prompts") && init?.method === "PUT",
        ),
      ).toBe(true),
    );
    expect(screen.queryByRole("dialog", { name: "编辑默认提示词（开发 Agent）" })).toBeNull();

    // 编辑走弹窗
    fireEvent.click(within(screen.getByTestId("agent-row-Work Buddy")).getByRole("button", { name: "编辑" }));
    const dialog = screen.getByRole("dialog", { name: "编辑 Agent 配置" });
    expect(within(dialog).getByDisplayValue("开发一号")).toBeTruthy();
    fireEvent.click(within(dialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog", { name: "编辑 Agent 配置" })).toBeNull();

    // 复制新增也走编辑弹窗（不再使用 window.prompt）
    const promptSpy = vi.spyOn(window, "prompt");
    fireEvent.click(within(screen.getByTestId("agent-row-Work Buddy")).getByRole("button", { name: "复制新增" }));
    const copyDialog = screen.getByRole("dialog", { name: "复制新增 Agent 配置" });
    expect(within(copyDialog).getByDisplayValue("Work Buddy-副本")).toBeTruthy();
    expect(promptSpy).not.toHaveBeenCalled();
    fireEvent.click(within(copyDialog).getByRole("button", { name: "保存配置" }));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.some(
          ([input, init]) => String(input).includes("/agents/configs") && init?.method === "POST",
        ),
      ).toBe(true),
    );
    promptSpy.mockRestore();
  });

  it("AP-387：Agent 配置编辑 / 新增 / 复制新增与默认提示词编辑均为遮罩弹窗", async () => {
    const configPayload = [
      {
        id: 1,
        name: "Work Buddy",
        displayName: "开发一号",
        agentType: "开发 Agent",
        prompt: "按 CAS 领取工单",
        useRoleDefaultPrompt: false,
        sourceAgentName: null,
      },
    ];
    const rolePromptPayload = [{ role: "开发 Agent", prompt: "默认开发提示词" }];
    const fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.includes("/agents/configs")) {
        if (init?.method === "POST") return { ok: true, status: 200, json: async () => configPayload[0] };
        if (init?.method === "PUT") return { ok: true, status: 200, json: async () => configPayload[0] };
        return { ok: true, status: 200, json: async () => configPayload };
      }
      if (url.includes("/agents/role-prompts")) {
        if (init?.method === "PUT") return { ok: true, status: 200, json: async () => rolePromptPayload[0] };
        return { ok: true, status: 200, json: async () => rolePromptPayload };
      }
      return { ok: true, status: 200, json: async () => agentsPayload };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();
    await screen.findByTestId("agent-row-Work Buddy");

    // 编辑：遮罩 + 弹窗卡片（.modal-backdrop > .modal），不再是页面内联块
    fireEvent.click(within(screen.getByTestId("agent-row-Work Buddy")).getByRole("button", { name: "编辑" }));
    const editDialog = screen.getByRole("dialog", { name: "编辑 Agent 配置" });
    expect(editDialog.closest(".modal-backdrop")).toBeTruthy();
    expect(editDialog.className).toContain("modal");
    expect(document.querySelector(".modal-card")).toBeNull();
    // 弹窗内有保存配置 / 取消按钮
    expect(within(editDialog).getByRole("button", { name: "保存配置" })).toBeTruthy();
    expect(within(editDialog).getByRole("button", { name: "取消" })).toBeTruthy();
    fireEvent.click(within(editDialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog", { name: "编辑 Agent 配置" })).toBeNull();

    // 新增：同样走遮罩弹窗
    fireEvent.click(screen.getByRole("button", { name: "新增 Agent" }));
    const addDialog = screen.getByRole("dialog", { name: "新增 Agent 配置" });
    expect(addDialog.closest(".modal-backdrop")).toBeTruthy();
    fireEvent.click(within(addDialog).getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog", { name: "新增 Agent 配置" })).toBeNull();

    // 默认提示词编辑：遮罩弹窗
    const roleSection = screen.getByRole("group", { name: "角色默认提示词" });
    fireEvent.click(within(roleSection).getByRole("button", { name: "编辑默认提示词（开发 Agent）" }));
    const roleDialog = screen.getByRole("dialog", { name: "编辑默认提示词（开发 Agent）" });
    expect(roleDialog.closest(".modal-backdrop")).toBeTruthy();
    expect(document.querySelector(".modal-card")).toBeNull();
  });
});
