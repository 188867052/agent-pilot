import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import { afterEach, describe, expect, it, vi } from "vitest";
import AgentManagementSettings from "./agent-management-settings";

function renderSettings() {
  return render(
    <MemoryRouter>
      <AgentManagementSettings />
    </MemoryRouter>
  );
}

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

function mockAgentsFetch() {
  return vi.fn(async (_input: RequestInfo | URL, _init?: RequestInit) => ({
    ok: true,
    status: 200,
    json: async () => agentsPayload
  }));
}

describe("AgentManagementSettings AP-295", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("只展示 Agent 状态表：7 列，无「待处理指令」与「操作」列", async () => {
    const fetchMock = mockAgentsFetch();
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();
    const section = await screen.findByRole("region", { name: "Agent 状态" });
    expect(within(section).getByRole("heading", { level: 2, name: "Agent 状态" })).toBeTruthy();

    const workingRow = await screen.findByTestId("agent-row-Work Buddy");
    expect(within(workingRow).getByText("Work Buddy")).toBeTruthy();
    expect(within(workingRow).getByText("WorkBuddy")).toBeTruthy();
    expect(within(workingRow).getByText("工作中")).toBeTruthy();
    expect(within(workingRow).getByRole("link", { name: "AP-211" })).toHaveAttribute("href", "/issues/AP-211");
    expect(within(workingRow).getByText("实现 Agent 管理模块")).toBeTruthy();
    expect(workingRow.textContent).toMatch(/00:03:\d{2}/);

    const idleRow = screen.getByTestId("agent-row-千问Go-3号");
    expect(within(idleRow).getByText("空闲")).toBeTruthy();
    expect(within(screen.getByTestId("agent-row-Cloud Agent")).getByText("离线")).toBeTruthy();

    const table = screen.getByRole("table", { name: "Agent 状态列表" });
    const headers = [...table.querySelectorAll("thead th")].map((th) => th.textContent);
    expect(headers).toEqual(["Agent", "类型", "状态", "当前工单", "当前任务", "已处理时长", "最后心跳"]);
    expect(table.textContent).not.toContain("待处理指令");
    expect(table.textContent).not.toContain("操作");

    const summary = section.querySelector(".agent-mgmt-summary")?.textContent ?? "";
    expect(summary).toContain("Agent 总数 3");
    expect(summary).toContain("工作中 1");
    expect(summary).toContain("空闲 1");
    expect(summary).toContain("离线 / 已停止 1");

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
    const cells = within(workingRow).getAllByRole("cell");
    const heartbeatCell = cells[cells.length - 1];
    expect(heartbeatCell.textContent).toBe("刚刚");
    expect(heartbeatCell.getAttribute("title")).toMatch(/\d{4}\/\d{1,2}\/\d{1,2}/);
    const offlineCell = within(screen.getByTestId("agent-row-Cloud Agent")).getAllByRole("cell").slice(-1)[0];
    expect(offlineCell.textContent).toBe("10 分钟前");
  });

  it("接口失败时展示错误提示", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: false,
      status: 500,
      json: async () => ({ message: "加载 Agent 状态失败" })
    })));
    renderSettings();
    expect(await screen.findByRole("alert")).toBeTruthy();
  });
});
