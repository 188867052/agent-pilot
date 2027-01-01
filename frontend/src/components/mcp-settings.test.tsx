import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConfirmProvider } from "./confirm-provider";
import McpSettings, { McpCallLogs } from "./mcp-settings";

const TOKEN_KEY = "jl_token";

/** AP-192：MCP 调用日志面板会在挂载时拉一次 /api/logs?mcp=true。 */
const LOGS_PAYLOAD = {
  items: [
    {
      id: 11,
      requestedAtUtc: "2026-12-24T10:00:00Z",
      statusCode: 200,
      durationMs: 12,
      responseBytes: 2048,
      succeeded: true,
      mcpMethod: "tools/call",
      mcpTool: "add_comment",
      callerIdentity: "Agent (agent@sso.com) · Python-urllib",
    },
    {
      id: 12,
      requestedAtUtc: "2026-12-24T10:01:00Z",
      statusCode: 200,
      durationMs: 4,
      responseBytes: 512,
      succeeded: true,
      mcpMethod: "tools/list",
      mcpTool: null,
      callerIdentity: null,
    },
  ],
  total: 2,
  page: 1,
  pageSize: 10,
  totalPages: 1,
};

function jsonResponse(status: number, payload: unknown): any {
  return { status, text: async () => (payload === null ? "" : JSON.stringify(payload)) };
}

/** AP-282：MCP 服务页「活跃 Agent」列表接口返回。 */
const ACTIVE_AGENTS_PAYLOAD = {
  checkedAtUtc: "2026-12-28T13:30:00Z",
  heartbeatIntervalSeconds: 300,
  total: 2,
  activeCount: 1,
  workingCount: 1,
  idleCount: 0,
  offlineCount: 1,
  stoppedCount: 0,
  agents: [
    {
      id: 7,
      name: "Work Buddy",
      agentType: "WorkBuddy",
      status: "working",
      currentIssueKey: "AP-282",
      currentIssueTitle: "在mcp模块下面添加活跃agent列表",
      currentTask: "实现活跃 Agent 列表",
      workStartedAtUtc: "2026-12-28T13:20:00Z",
      durationSeconds: 840,
      lastHeartbeatAtUtc: "2026-12-28T13:29:48Z",
      secondsSinceHeartbeat: 12,
      nextHeartbeatDueAtUtc: "2026-12-28T13:34:48Z",
      heartbeatOverdue: false,
      overdueSeconds: 0,
      pendingCommands: 2,
    },
    {
      id: 3,
      name: "千问Go-3号",
      agentType: "千问Go",
      status: "offline",
      currentIssueKey: null,
      currentIssueTitle: null,
      currentTask: null,
      workStartedAtUtc: null,
      durationSeconds: 0,
      lastHeartbeatAtUtc: "2026-12-28T13:15:00Z",
      secondsSinceHeartbeat: 900,
      nextHeartbeatDueAtUtc: "2026-12-28T13:20:00Z",
      heartbeatOverdue: true,
      overdueSeconds: 600,
      pendingCommands: 0,
    },
  ],
};

function activeAgentsResponse(payload: unknown = ACTIVE_AGENTS_PAYLOAD): any {
  return { ok: true, status: 200, json: async () => payload };
}

function logsResponse(): any {
  return {
    ok: true,
    status: 200,
    json: async () => LOGS_PAYLOAD,
  };
}

function rpcResponses(order: string[]) {
  return async (input: any, init?: any): Promise<any> => {
    const url = String(input);
    if (url.startsWith("/api/logs")) return logsResponse();
    if (url.startsWith("/api/agents/active")) return activeAgentsResponse();

    const body = JSON.parse(String(init?.body ?? "{}"));
    const method = body.method;
    if (order.includes(`fail_${method}`)) {
      return jsonResponse(200, { jsonrpc: "2.0", id: body.id, error: { code: -32603, message: "服务端异常" } });
    }
    if (method === "initialize") {
      return jsonResponse(200, {
        jsonrpc: "2.0",
        id: body.id,
        result: {
          protocolVersion: "2024-11-05",
          serverInfo: { name: "agent-pilot", version: "1.0" },
          capabilities: { tools: {} },
        },
      });
    }
    if (method === "notifications/initialized") {
      return { status: 202, text: async () => "" };
    }
    if (method === "tools/list") {
      const tools = [
        "whoami",
        "list_projects",
        "get_project",
        "get_board",
        "list_issues",
        "get_issue",
        "list_comments",
        "list_sprints",
        "get_dashboard",
        "list_issue_history",
        "create_issue",
        "update_issue",
        "move_issue",
        "add_comment",
      ].map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
      return jsonResponse(200, { jsonrpc: "2.0", id: body.id, result: { tools } });
    }
    if (method === "tools/call") {
      const payload = JSON.stringify({ user: { id: 7, email: "agent@sso.com", name: "Agent" } });
      return jsonResponse(200, {
        jsonrpc: "2.0",
        id: body.id,
        result: { content: [{ type: "text", text: payload }], isError: false },
      });
    }
    return { status: 405, text: async () => "" };
  };
}

/** 只取 MCP JSON-RPC 请求的方法名（过滤掉日志面板的 GET 请求）。 */
function rpcMethods(fetchMock: any): string[] {
  return fetchMock.mock.calls
    .filter((call: any[]) => String(call[0]).startsWith("/api/mcp"))
    .map((call: any[]) => JSON.parse(String(call[1]?.body)).method);
}

/** AP-198：MCP 日志面板清理入口依赖 useConfirm，渲染需包 ConfirmProvider。 */
function renderSettings() {
  return render(
    <ConfirmProvider>
      <McpSettings />
    </ConfirmProvider>,
  );
}

/** AP-272：调用日志已拆为独立设置菜单，日志用例直接渲染该面板。 */
function renderLogs() {
  return render(
    <ConfirmProvider>
      <McpCallLogs />
    </ConfirmProvider>,
  );
}

describe("McpSettings 一键测试", () => {
  beforeEach(() => {
    localStorage.setItem(TOKEN_KEY, "test-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(TOKEN_KEY);
  });

  it("AP-282: 展示活跃 Agent 列表（ID、名称、上报时间、当前工单与任务、处理时长）", async () => {
    const fetchMock = vi.fn(rpcResponses([]));
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();

    const table = await screen.findByRole("table", { name: "活跃 Agent 列表" });
    const rows = within(table).getAllByRole("row");
    expect(rows).toHaveLength(3);

    const working = within(table).getByTestId("active-agent-row-Work Buddy");
    expect(within(working).getByText("7")).toBeInTheDocument();
    expect(within(working).getByText("WorkBuddy")).toBeInTheDocument();
    expect(within(working).getByText("工作中")).toBeInTheDocument();
    expect(within(working).getByText("12 秒前", { exact: false })).toBeInTheDocument();
    const issueLink = within(working).getByRole("link", { name: "AP-282" });
    expect(issueLink).toHaveAttribute("href", "/issues/AP-282");
    expect(within(working).getByText("在mcp模块下面添加活跃agent列表")).toBeInTheDocument();
    expect(within(working).getByText("实现活跃 Agent 列表")).toBeInTheDocument();
    expect(within(working).getByText("14 分钟")).toBeInTheDocument();
    // AP-287：活跃 Agent 表格去掉「待领取指令」列
    expect(within(table).queryByText("待领取指令")).toBeNull();

    const offline = within(table).getByTestId("active-agent-row-千问Go-3号");
    expect(within(offline).getByText("离线")).toBeInTheDocument();
    expect(within(offline).getByText("心跳超时 10 分钟", { exact: false })).toBeInTheDocument();
    expect(within(offline).getByText("15 分钟前", { exact: false })).toBeInTheDocument();
    expect(within(offline).getAllByText("—").length).toBeGreaterThanOrEqual(3);
    expect(fetchMock.mock.calls.some((call: any[]) => String(call[0]) === "/api/agents/active")).toBe(true);
  });

  it("AP-282: 活跃 Agent 接口失败时在面板内提示错误", async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.startsWith("/api/agents/active")) {
        return { ok: false, status: 500, json: async () => ({ message: "活跃 Agent 查询失败" }) };
      }
      return rpcResponses([])(input);
    });
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();

    const alertText = await screen.findByText("活跃 Agent 查询失败");
    expect(alertText).toBeInTheDocument();
  });

  it("AP-185: 展示一键测试入口与四个测试步骤", () => {
    renderSettings();
    expect(screen.getByRole("button", { name: "一键测试" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "MCP 测试步骤" })).toBeInTheDocument();
    expect(screen.getAllByText("待执行")).toHaveLength(4);
  });

  it("AP-185: 点击一键测试依次完成四步并全部通过", async () => {
    const fetchMock = vi.fn(rpcResponses([]));
    vi.stubGlobal("fetch", fetchMock);
    renderSettings();

    fireEvent.click(screen.getByRole("button", { name: "一键测试" }));

    expect(await screen.findByText("tools/call whoami 身份验证")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText("通过")).toHaveLength(4));
    expect(await screen.findByRole("status")).toHaveTextContent("全部通过");
    expect(rpcMethods(fetchMock)).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call"]);
    expect(fetchMock).toHaveBeenCalledWith(
      "/api/mcp",
      expect.objectContaining({
        headers: expect.objectContaining({ Authorization: "Bearer test-token" }),
      }),
    );
  });

  it("AP-185: initialize 失败时标记该步骤并终止后续", async () => {
    vi.stubGlobal("fetch", vi.fn(rpcResponses(["fail_initialize"])));
    renderSettings();

    fireEvent.click(screen.getByRole("button", { name: "一键测试" }));

    expect(await screen.findByRole("status")).toHaveTextContent("测试未全部通过");
    expect(screen.getByText("失败")).toBeInTheDocument();
    expect(screen.getAllByText("待执行")).toHaveLength(3);
  });

  it("AP-185: tools/list 缺少工具时给出缺失说明", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any, init?: any) => {
        if (String(input).startsWith("/api/logs")) return logsResponse();
        const body = JSON.parse(String(init?.body ?? "{}"));
        if (body.method === "initialize") {
          return jsonResponse(200, {
            jsonrpc: "2.0",
            id: body.id,
            result: { serverInfo: { name: "agent-pilot", version: "1.0" } },
          });
        }
        if (body.method === "notifications/initialized") return { status: 202, text: async () => "" };
        return jsonResponse(200, { jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "whoami" }] } });
      }),
    );
    renderSettings();

    fireEvent.click(screen.getByRole("button", { name: "一键测试" }));

    expect(await screen.findByRole("status")).toHaveTextContent("缺少工具：list_projects");
  });
});

describe("McpSettings MCP 调用日志", () => {
  beforeEach(() => {
    localStorage.setItem(TOKEN_KEY, "test-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(TOKEN_KEY);
  });

  it("AP-192: 展示调用日志表格与解析出的工具名", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        if (String(input).startsWith("/api/logs")) return logsResponse();
        return { status: 405, text: async () => "" };
      }),
    );
    renderLogs();

    expect(screen.getByRole("heading", { name: "MCP 调用日志" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "MCP 调用日志" });
    expect(table).toBeInTheDocument();
    expect(within(table).getByText("add_comment")).toBeInTheDocument();
    expect(within(table).getByText("tools/list")).toBeInTheDocument();
    // AP-287：展示调用者身份列
    expect(within(table).getByRole("button", { name: "按调用者身份排序" })).toBeInTheDocument();
    expect(within(table).getByText("Agent (agent@sso.com) · Python-urllib")).toBeInTheDocument();
    expect(within(table).getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.getByText(/共 2 条/)).toBeInTheDocument();
  });

  it("AP-272: 点击日志行按需加载请求/响应并在弹窗中高亮展示", async () => {
    const fetchMock = vi.fn(async (input: any) => {
      const url = String(input);
      if (url.includes("/payload"))
        return {
          ok: true,
          status: 200,
          json: async () => ({
            id: 11,
            requestBody: JSON.stringify({ jsonrpc: "2.0", method: "tools/call", params: { name: "add_comment" } }),
            responseBody: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { isError: false } }),
          }),
        };
      if (url.startsWith("/api/logs")) return logsResponse();
      return { status: 405, text: async () => "" };
    });
    vi.stubGlobal("fetch", fetchMock);
    renderLogs();

    const table = await screen.findByRole("table", { name: "MCP 调用日志" });
    fireEvent.click(within(table).getAllByRole("button", { name: "查看请求 / 响应" })[0]);

    const dialog = await screen.findByRole("dialog", { name: "MCP 调用详情" });
    expect(await within(dialog).findByLabelText("MCP 请求正文")).toHaveTextContent("tools/call");
    expect(within(dialog).getByLabelText("MCP 响应正文")).toHaveTextContent("isError");
    expect(dialog.querySelectorAll(".json-key").length).toBeGreaterThan(0);
    expect(fetchMock.mock.calls.some((call: any[]) => String(call[0]).includes("/logs/11/payload"))).toBe(true);
  });

  it("AP-272: 日志详情加载失败时在弹窗内显示错误", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        if (String(input).includes("/payload")) throw new Error("详情加载失败");
        if (String(input).startsWith("/api/logs")) return logsResponse();
        return { status: 405, text: async () => "" };
      }),
    );
    renderLogs();
    const table = await screen.findByRole("table", { name: "MCP 调用日志" });
    fireEvent.click(within(table).getAllByRole("button", { name: "查看请求 / 响应" })[0]);
    expect(await screen.findByRole("alert")).toHaveTextContent("详情加载失败");
  });

  it("AP-192: 请求固定带 mcp=true，默认按时间倒序取最近 24 小时", async () => {
    const fetchMock = vi.fn(async (input: any) => {
      if (String(input).startsWith("/api/logs")) return logsResponse();
      return { status: 405, text: async () => "" };
    });
    vi.stubGlobal("fetch", vi.fn(fetchMock));
    renderLogs();

    await screen.findByRole("table", { name: "MCP 调用日志" });
    const call = fetchMock.mock.calls.find((item: any[]) => String(item[0]).startsWith("/api/logs"));
    const query = new URLSearchParams(String(call![0]).split("?")[1]);
    expect(query.get("mcp")).toBe("true");
    expect(query.get("range")).toBe("24h");
    expect(query.get("sortBy")).toBe("time");
    expect(query.get("sortDir")).toBe("desc");
  });

  it("AP-192: 搜索工具名按关键字重新查询", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        if (String(input).startsWith("/api/logs")) return logsResponse();
        return { status: 405, text: async () => "" };
      }),
    );
    renderLogs();
    await screen.findByRole("table", { name: "MCP 调用日志" });

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索 MCP 调用日志" }), {
      target: { value: "add_comment" },
    });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));

    await waitFor(() => {
      const call = (globalThis.fetch as any).mock.calls
        .filter((item: any[]) => String(item[0]).includes("search=add_comment"))
        .at(-1);
      expect(call).toBeTruthy();
    });
  });

  it("AP-247: 展示 Response 大小列并按 KB 显示、支持按大小排序", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        if (String(input).startsWith("/api/logs")) return logsResponse();
        return { status: 405, text: async () => "" };
      }),
    );
    renderLogs();

    const table = await screen.findByRole("table", { name: "MCP 调用日志" });
    expect(within(table).getByText("Response 大小（KB）")).toBeInTheDocument();
    expect(within(table).getByText("2.0 KB")).toBeInTheDocument();
    expect(within(table).getByText("0.5 KB")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "按Response 大小（KB）排序" }));

    await waitFor(() => {
      const call = (globalThis.fetch as any).mock.calls
        .filter((item: any[]) => String(item[0]).includes("sortBy=responsebytes"))
        .at(-1);
      expect(call).toBeTruthy();
      expect(String(call[0])).toContain("sortDir=desc");
    });
  });

  it("AP-192: 点击表头切换排序字段", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any) => {
        if (String(input).startsWith("/api/logs")) return logsResponse();
        return { status: 405, text: async () => "" };
      }),
    );
    renderLogs();
    await screen.findByRole("table", { name: "MCP 调用日志" });

    fireEvent.click(screen.getByRole("button", { name: "按MCP 工具排序" }));

    await waitFor(() => {
      const call = (globalThis.fetch as any).mock.calls
        .filter((item: any[]) => String(item[0]).includes("sortBy=mcptool"))
        .at(-1);
      expect(call).toBeTruthy();
    });
  });

  it("AP-198: 清理入口需二次确认，确认后按范围带 mcp=true 调 DELETE 并提示条数", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any, init?: any) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (method === "DELETE")
          return { ok: true, status: 200, json: async () => ({ range: "7d", deleted: 12, scope: "mcp" }) };
        if (url.startsWith("/api/logs")) return logsResponse();
        return { status: 405, text: async () => "" };
      }),
    );
    renderLogs();
    await screen.findByRole("table", { name: "MCP 调用日志" });

    fireEvent.change(screen.getByRole("combobox", { name: "MCP 日志清理范围" }), { target: { value: "7d" } });
    fireEvent.click(screen.getByRole("button", { name: "清理日志" }));

    // 未确认前不发 DELETE 请求
    expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);

    fireEvent.click(await screen.findByRole("button", { name: "确认清理" }));
    await waitFor(() => expect(calls.some((call) => call.startsWith("DELETE"))).toBe(true));
    const del = calls.find((call) => call.startsWith("DELETE"))!;
    expect(del).toContain("range=7d");
    expect(del).toContain("mcp=true");
    await screen.findByText("已清理 12 条 MCP 调用日志");
  });

  it("AP-198: 取消清理确认不会调用删除接口", async () => {
    const calls: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: any, init?: any) => {
        const url = String(input);
        const method = init?.method ?? "GET";
        calls.push(`${method} ${url}`);
        if (url.startsWith("/api/logs")) return logsResponse();
        return { status: 405, text: async () => "" };
      }),
    );
    renderLogs();
    await screen.findByRole("table", { name: "MCP 调用日志" });

    fireEvent.click(screen.getByRole("button", { name: "清理日志" }));
    fireEvent.click(await screen.findByRole("button", { name: "取消" }));
    await waitFor(() => expect(screen.queryByRole("button", { name: "取消" })).not.toBeInTheDocument());
    expect(calls.some((call) => call.startsWith("DELETE"))).toBe(false);
  });
});
