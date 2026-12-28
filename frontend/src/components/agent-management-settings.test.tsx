import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AgentManagementSettings from "./agent-management-settings";

const agentsPayload = [
  {
    id: 1,
    name: "Work Buddy",
    agentType: "WorkBuddy",
    status: "working",
    currentIssueKey: "AP-211",
    currentTask: "实现 Agent 管理模块",
    workStartedAtUtc: new Date(Date.now() - 192000).toISOString().replace(/Z$/, ""),
    durationSeconds: 192,
    lastHeartbeatAtUtc: new Date().toISOString(),
    updatedAtUtc: new Date().toISOString(),
    pendingCommands: 2
  },
  {
    id: 2,
    name: "千问Go-3号",
    agentType: "千问Go",
    status: "idle",
    currentIssueKey: null,
    currentTask: null,
    workStartedAtUtc: null,
    durationSeconds: 0,
    lastHeartbeatAtUtc: new Date().toISOString(),
    updatedAtUtc: new Date().toISOString(),
    pendingCommands: 0
  },
  {
    id: 3,
    name: "Cloud Agent",
    agentType: "Cloud",
    status: "offline",
    currentIssueKey: null,
    currentTask: null,
    workStartedAtUtc: null,
    durationSeconds: 0,
    lastHeartbeatAtUtc: new Date(Date.now() - 600000).toISOString(),
    updatedAtUtc: new Date().toISOString(),
    pendingCommands: 0
  }
];

const commandsPayload = [
  {
    id: 11,
    agentName: "Work Buddy",
    commandType: "instruction",
    message: "请汇报当前进度",
    status: "pending",
    createdByUserId: 8,
    createdAtUtc: new Date().toISOString(),
    consumedAtUtc: null,
    completedAtUtc: null,
    result: null
  },
  {
    id: 10,
    agentName: "Work Buddy",
    commandType: "start",
    message: "开始工作",
    status: "done",
    createdByUserId: 8,
    createdAtUtc: new Date(Date.now() - 60000).toISOString(),
    consumedAtUtc: new Date().toISOString(),
    completedAtUtc: new Date().toISOString(),
    result: "已开始"
  }
];

const workBuddyConfigPayload = {
  clientId: "",
  hasClientSecret: false,
  redirectUri: "https://agentpilot.ink/api/workbuddy/callback",
  authorized: false,
  openId: null,
  tokenExpiresAtUtc: null,
  lastError: null,
  online: null,
  apiBaseUrl: "https://www.workbuddy.cn",
  requiredScope: "user.localassistant.invokable user.localassistant.readable",
  callbackPath: "/api/workbuddy/callback",
  localApiBaseUrl: "",
  hasLocalApiToken: false,
  localApiOnline: null
};

function mockFetch(options?: { workBuddyConfig?: typeof workBuddyConfigPayload; sendError?: string; sendResponse?: Record<string, unknown>; commandTotal?: number }) {
  let currentConfig = { ...(options?.workBuddyConfig ?? workBuddyConfigPayload) };
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? "GET";
    if (url.includes("/api/workbuddy/config")) {
      if (method === "PUT") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        currentConfig = {
          ...currentConfig,
          clientId: body.clientId,
          hasClientSecret: Boolean(body.clientSecret) || currentConfig.hasClientSecret,
          redirectUri: body.redirectUri || currentConfig.redirectUri,
          localApiBaseUrl: body.localApiBaseUrl ?? currentConfig.localApiBaseUrl,
          hasLocalApiToken: Boolean(body.localApiToken) || currentConfig.hasLocalApiToken
        };
        return { ok: true, status: 200, json: async () => currentConfig };
      }
      return { ok: true, status: 200, json: async () => currentConfig };
    }
    if (url.includes("/api/workbuddy/authorize-url")) {
      return { ok: true, status: 200, json: async () => ({ authorizeUrl: "https://www.workbuddy.cn/openapi/v2/authorize?client_id=app_1&state=s1", state: "s1" }) };
    }
    if (url.includes("/api/workbuddy/send")) {
      if (options?.sendError) {
        return { ok: false, status: 400, json: async () => ({ message: options.sendError }) };
      }
      return { ok: true, status: 200, json: async () => (options?.sendResponse ?? { success: true, messageId: "msg-001", error: null, commandId: 99, requestId: "req-1", mode: null, queued: false, result: null }) };
    }
    if (method === "POST") {
      return { ok: true, status: 200, json: async () => ({ id: 99 }) };
    }
    if (url.includes("/api/agents/commands/paged")) {
      const query = new URL(url, "http://localhost").searchParams;
      const page = Number(query.get("page") ?? "1");
      const pageSize = Number(query.get("pageSize") ?? "20");
      const total = options?.commandTotal ?? commandsPayload.length;
      return {
        ok: true,
        status: 200,
        json: async () => ({ items: commandsPayload, total, page, pageSize, totalPages: Math.max(1, Math.ceil(total / pageSize)) })
      };
    }
    if (url.includes("/api/agents/commands")) {
      return { ok: true, status: 200, json: async () => commandsPayload };
    }
    return { ok: true, status: 200, json: async () => agentsPayload };
  });
}

describe("AgentManagementSettings", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", mockFetch());
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AP-211: 展示 Agent 状态、当前工单/任务、处理时长与指令记录", async () => {
    render(<AgentManagementSettings />);
    const section = await screen.findByRole("region", { name: "Agent 管理" });
    const workingRow = await screen.findByTestId("agent-row-Work Buddy");
    expect(within(workingRow).getByText("Work Buddy")).toBeTruthy();
    expect(within(workingRow).getByText("WorkBuddy")).toBeTruthy();
    expect(within(workingRow).getByText("工作中")).toBeTruthy();
    expect(within(workingRow).getByText("AP-211")).toBeTruthy();
    expect(within(workingRow).getByText("实现 Agent 管理模块")).toBeTruthy();
    expect(workingRow.textContent).toMatch(/00:03:\d{2}/);
    expect(within(workingRow).getByText("2")).toBeTruthy();

    const idleRow = screen.getByTestId("agent-row-千问Go-3号");
    expect(within(idleRow).getByText("空闲")).toBeTruthy();
    expect(within(screen.getByTestId("agent-row-Cloud Agent")).getByText("离线")).toBeTruthy();
    expect(section.querySelector(".agent-mgmt-summary")?.textContent).toContain("待处理指令 2");

    const commandsTable = screen.getByRole("table", { name: "Agent 指令列表" });
    expect(commandsTable.textContent).toContain("请汇报当前进度");
    expect(commandsTable.textContent).toContain("待领取");
    expect(commandsTable.textContent).toContain("已完成");
    expect(commandsTable.textContent).toContain("已开始");

    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/agents"), expect.anything());
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/agents/commands/paged?"), expect.anything());
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("sortBy=createdAt"), expect.anything());
  });

  it("AP-279: Agent 指令记录支持关键词搜索、表头排序与分页", async () => {
    vi.stubGlobal("fetch", mockFetch({ commandTotal: 45 }));
    render(<AgentManagementSettings />);
    const table = await screen.findByRole("table", { name: "Agent 指令列表" });
    expect(table.textContent).toContain("请汇报当前进度");
    expect(screen.getByText("共 45 条 · Agent 通过 MCP 工具 list_agent_commands / ack_agent_command 拉取并确认")).toBeTruthy();
    expect(screen.getByText("第 1 / 3 页")).toBeTruthy();
    const pagedUrls = () => vi.mocked(fetch).mock.calls.map(([input]) => String(input)).filter((url) => url.includes("/api/agents/commands/paged?"));

    // 关键词搜索：回车 / 点搜索后回到第 1 页并带上 search 参数
    fireEvent.change(screen.getByLabelText("搜索 Agent 指令记录"), { target: { value: "AP-279" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => expect(pagedUrls().some((url) => url.includes("search=AP-279") && url.includes("page=1"))).toBe(true));

    // 表头排序：按 Agent 排序默认升序，再点一次切降序
    fireEvent.click(screen.getByRole("button", { name: "按Agent排序" }));
    await waitFor(() => expect(pagedUrls().some((url) => url.includes("sortBy=agent") && url.includes("sortDir=asc"))).toBe(true));
    expect(within(table).getByRole("columnheader", { name: /Agent/ }).getAttribute("aria-sort")).toBe("ascending");
    fireEvent.click(screen.getByRole("button", { name: "按Agent排序" }));
    await waitFor(() => expect(pagedUrls().some((url) => url.includes("sortBy=agent") && url.includes("sortDir=desc"))).toBe(true));
    expect(within(table).getByRole("columnheader", { name: /Agent/ }).getAttribute("aria-sort")).toBe("descending");

    // 分页：下一页 / 每页条数切换
    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    await waitFor(() => expect(pagedUrls().some((url) => url.includes("page=2"))).toBe(true));
    expect(screen.getByText("第 2 / 3 页")).toBeTruthy();
    fireEvent.change(screen.getByLabelText("每页 Agent 指令记录数"), { target: { value: "50" } });
    await waitFor(() => expect(pagedUrls().some((url) => url.includes("pageSize=50") && url.includes("page=1"))).toBe(true));
    expect(screen.getByText("第 1 / 1 页")).toBeTruthy();
  });

  it("AP-211: 可登记 Agent、开始/结束工作并发送指令", async () => {
    render(<AgentManagementSettings />);
    await screen.findByTestId("agent-row-Work Buddy");

    fireEvent.change(screen.getByLabelText("新 Agent 名称"), { target: { value: "Cloud Bot" } });
    fireEvent.change(screen.getByLabelText("新 Agent 类型"), { target: { value: "Cloud" } });
    fireEvent.click(screen.getByRole("button", { name: "登记 Agent" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已登记 Agent：Cloud Bot"));
    const registerCall = vi.mocked(fetch).mock.calls.find(([, init]) => init?.method === "POST"
      && String(init.body).includes("Cloud Bot"));
    expect(String(registerCall?.[1]?.body)).toContain('"agentType":"Cloud"');

    fireEvent.click(screen.getByRole("button", { name: "开始工作：Work Buddy" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([, init]) =>
      init?.method === "POST" && String(init.body).includes('"commandType":"start"'))).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "结束工作：Work Buddy" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([, init]) =>
      init?.method === "POST" && String(init.body).includes('"commandType":"stop"'))).toBe(true));

    fireEvent.click(screen.getByRole("button", { name: "发指令：Work Buddy" }));
    fireEvent.change(screen.getByLabelText("指令内容"), { target: { value: "整理今日处理工单并汇报" } });
    fireEvent.click(screen.getByRole("button", { name: "发送指令" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([, init]) =>
      init?.method === "POST" && String(init.body).includes('"commandType":"instruction"')
      && String(init.body).includes("整理今日处理工单并汇报"))).toBe(true));
  });

  it("AP-261: 展示 WorkBuddy 本机任务区块，可保存配置并发起 OAuth 授权", async () => {
    const openSpy = vi.fn();
    vi.stubGlobal("open", openSpy);
    render(<AgentManagementSettings />);
    const region = await screen.findByRole("region", { name: "WorkBuddy 本机任务" });
    expect(within(region).getAllByText("未配置").length).toBeGreaterThan(0);
    expect(within(region).getByText("未授权")).toBeTruthy();
    expect(within(region).getByLabelText("本机任务指令")).toBeTruthy();
    // 提及工单编号/链接时服务端会自动附加工单上下文并注入本机动作接口，页面需说明该行为。
    expect(region.textContent).toContain("自动附带该工单的标题、状态");
    expect(region.textContent).toContain("AGENT_PILOT_TASK_TOKEN");
    expect(within(region).getByRole("button", { name: "前往授权" }).hasAttribute("disabled")).toBe(true);

    fireEvent.change(within(region).getByLabelText("WorkBuddy Client ID"), { target: { value: "app_123" } });
    fireEvent.change(within(region).getByLabelText("WorkBuddy Client Secret"), { target: { value: "sk_secret" } });
    fireEvent.click(within(region).getByRole("button", { name: "保存配置" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已保存 WorkBuddy 本机任务配置"));
    const putCall = vi.mocked(fetch).mock.calls.find(([, init]) =>
      init?.method === "PUT" && String(init.body).includes("app_123"));
    expect(putCall).toBeTruthy();
    expect(String(putCall?.[1]?.body)).toContain('"clientSecret":"sk_secret"');

    await waitFor(() => expect(within(region).getByRole("button", { name: "前往授权" }).hasAttribute("disabled")).toBe(false));
    fireEvent.click(within(region).getByRole("button", { name: "前往授权" }));
    await waitFor(() => expect(vi.mocked(fetch).mock.calls.some(([url, init]) =>
      String(url).includes("/api/workbuddy/authorize-url") && init?.method === "POST")).toBe(true));
    await waitFor(() => expect(openSpy).toHaveBeenCalledWith(
      expect.stringContaining("openapi/v2/authorize"), "_blank", "noopener,noreferrer"));
  });

  it("AP-261: 已授权时向本机 WorkBuddy 发送任务指令并提示 message_id", async () => {
    vi.stubGlobal("fetch", mockFetch({
      workBuddyConfig: {
        ...workBuddyConfigPayload,
        clientId: "app_123",
        hasClientSecret: true,
        authorized: true,
        openId: "op_1",
        online: true
      }
    }));
    render(<AgentManagementSettings />);
    const region = await screen.findByRole("region", { name: "WorkBuddy 本机任务" });
    await waitFor(() => expect(within(region).getByText("已授权")).toBeTruthy());
    expect(within(region).getByText("在线")).toBeTruthy();
    expect(within(region).getByText("op_1")).toBeTruthy();

    fireEvent.change(within(region).getByLabelText("本机任务指令"), { target: { value: "整理今日处理工单并汇报" } });
    fireEvent.click(within(region).getByRole("button", { name: "发送到本机 WorkBuddy" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("msg-001"));
    const sendCall = vi.mocked(fetch).mock.calls.find(([url, init]) =>
      String(url).includes("/api/workbuddy/send") && init?.method === "POST");
    expect(sendCall).toBeTruthy();
    expect(String(sendCall?.[1]?.body)).toContain("整理今日处理工单并汇报");
  });

  it("AP-261: 配置 frp 本机任务 API 后可保存，frp 直连与降级排队有不同提示", async () => {
    vi.stubGlobal("fetch", mockFetch({
      workBuddyConfig: { ...workBuddyConfigPayload, localApiBaseUrl: "http://122.51.32.81:18990", hasLocalApiToken: true, localApiOnline: true },
      sendResponse: { success: true, messageId: null, error: null, commandId: 101, requestId: null, mode: "queue", queued: true, result: "frp 通道不可用，已进入数据库队列" }
    }));
    render(<AgentManagementSettings />);
    const region = await screen.findByRole("region", { name: "WorkBuddy 本机任务" });
    await waitFor(() => expect(within(region).getByText("在线")).toBeTruthy());
    expect((within(region).getByLabelText("本机任务 API 地址") as HTMLInputElement).value).toBe("http://122.51.32.81:18990");

    fireEvent.change(within(region).getByLabelText("本机任务指令"), { target: { value: "汇报本机状态" } });
    fireEvent.click(within(region).getByRole("button", { name: "发送到本机 WorkBuddy" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("等待本机 worker 领取执行"));
    expect(screen.getByRole("status").textContent).toContain("指令 #101");

    vi.mocked(fetch).mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ success: true, messageId: null, error: null, commandId: 102, requestId: null, mode: "frp", queued: false, result: "本机已执行" }) } as Response);
    fireEvent.change(within(region).getByLabelText("本机任务指令"), { target: { value: "再执行一次" } });
    fireEvent.click(within(region).getByRole("button", { name: "发送到本机 WorkBuddy" }));
    await waitFor(() => expect(screen.getByRole("status").textContent).toContain("已通过 frp 在本机执行"));
  });

  it("AP-261: 下发失败时展示错误提示且保留输入内容", async () => {
    vi.stubGlobal("fetch", mockFetch({
      workBuddyConfig: { ...workBuddyConfigPayload, clientId: "app_123", hasClientSecret: true, authorized: true },
      sendError: "尚未完成 WorkBuddy 授权，请先点击「前往授权」完成 OAuth 授权后再下发任务。"
    }));
    render(<AgentManagementSettings />);
    const region = await screen.findByRole("region", { name: "WorkBuddy 本机任务" });
    fireEvent.change(within(region).getByLabelText("本机任务指令"), { target: { value: "汇报进度" } });
    fireEvent.click(within(region).getByRole("button", { name: "发送到本机 WorkBuddy" }));
    await waitFor(() => expect(screen.getByRole("alert").textContent).toContain("尚未完成 WorkBuddy 授权"));
    expect((within(region).getByLabelText("本机任务指令") as HTMLInputElement).value).toBe("汇报进度");
  });
});
