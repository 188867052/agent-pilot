import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import McpSettings from "./mcp-settings";

const TOKEN_KEY = "jl_token";

/** AP-192：MCP 调用日志面板会在挂载时拉一次 /api/logs?mcp=true。 */
const LOGS_PAYLOAD = {
  items: [
    {
      id: 11,
      requestedAtUtc: "2026-12-24T10:00:00Z",
      statusCode: 200,
      durationMs: 12,
      succeeded: true,
      mcpMethod: "tools/call",
      mcpTool: "add_comment"
    },
    {
      id: 12,
      requestedAtUtc: "2026-12-24T10:01:00Z",
      statusCode: 200,
      durationMs: 4,
      succeeded: true,
      mcpMethod: "tools/list",
      mcpTool: null
    }
  ],
  total: 2,
  page: 1,
  pageSize: 10,
  totalPages: 1
};

function jsonResponse(status: number, payload: unknown): any {
  return { status, text: async () => (payload === null ? "" : JSON.stringify(payload)) };
}

function logsResponse(): any {
  return {
    ok: true,
    status: 200,
    json: async () => LOGS_PAYLOAD
  };
}

function rpcResponses(order: string[]) {
  return async (input: any, init?: any): Promise<any> => {
    const url = String(input);
    if (url.startsWith("/api/logs")) return logsResponse();

    const body = JSON.parse(String(init?.body ?? "{}"));
    const method = body.method;
    if (order.includes("fail_" + method)) {
      return jsonResponse(200, { jsonrpc: "2.0", id: body.id, error: { code: -32603, message: "服务端异常" } });
    }
    if (method === "initialize") {
      return jsonResponse(200, { jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "agent-pilot", version: "1.0" }, capabilities: { tools: {} } } });
    }
    if (method === "notifications/initialized") {
      return { status: 202, text: async () => "" };
    }
    if (method === "tools/list") {
      const tools = ["whoami", "list_projects", "get_project", "get_board", "list_issues", "get_issue", "list_comments", "list_sprints", "get_dashboard", "list_issue_history", "create_issue", "update_issue", "move_issue", "add_comment"]
        .map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
      return jsonResponse(200, { jsonrpc: "2.0", id: body.id, result: { tools } });
    }
    if (method === "tools/call") {
      const payload = JSON.stringify({ user: { id: 7, email: "agent@sso.com", name: "Agent" } });
      return jsonResponse(200, { jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: payload }], isError: false } });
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

describe("McpSettings 一键测试", () => {
  beforeEach(() => {
    localStorage.setItem(TOKEN_KEY, "test-token");
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    localStorage.removeItem(TOKEN_KEY);
  });

  it("AP-185: 展示一键测试入口与四个测试步骤", () => {
    render(<McpSettings />);
    expect(screen.getByRole("button", { name: "一键测试" })).toBeInTheDocument();
    expect(screen.getByRole("list", { name: "MCP 测试步骤" })).toBeInTheDocument();
    expect(screen.getAllByText("待执行")).toHaveLength(4);
  });

  it("AP-185: 点击一键测试依次完成四步并全部通过", async () => {
    const fetchMock = vi.fn(rpcResponses([]));
    vi.stubGlobal("fetch", fetchMock);
    render(<McpSettings />);

    fireEvent.click(screen.getByRole("button", { name: "一键测试" }));

    expect(await screen.findByText("tools/call whoami 身份验证")).toBeInTheDocument();
    await waitFor(() => expect(screen.getAllByText("通过")).toHaveLength(4));
    expect(await screen.findByRole("status")).toHaveTextContent("全部通过");
    expect(rpcMethods(fetchMock)).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call"]);
    expect(fetchMock).toHaveBeenCalledWith("/api/mcp", expect.objectContaining({
      headers: expect.objectContaining({ Authorization: "Bearer test-token" })
    }));
  });

  it("AP-185: initialize 失败时标记该步骤并终止后续", async () => {
    vi.stubGlobal("fetch", vi.fn(rpcResponses(["fail_initialize"])));
    render(<McpSettings />);

    fireEvent.click(screen.getByRole("button", { name: "一键测试" }));

    expect(await screen.findByRole("status")).toHaveTextContent("测试未全部通过");
    expect(screen.getByText("失败")).toBeInTheDocument();
    expect(screen.getAllByText("待执行")).toHaveLength(3);
  });

  it("AP-185: tools/list 缺少工具时给出缺失说明", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: any, init?: any) => {
      if (String(input).startsWith("/api/logs")) return logsResponse();
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method === "initialize") {
        return jsonResponse(200, { jsonrpc: "2.0", id: body.id, result: { serverInfo: { name: "agent-pilot", version: "1.0" } } });
      }
      if (body.method === "notifications/initialized") return { status: 202, text: async () => "" };
      return jsonResponse(200, { jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "whoami" }] } });
    }));
    render(<McpSettings />);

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
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      if (String(input).startsWith("/api/logs")) return logsResponse();
      return { status: 405, text: async () => "" };
    }));
    render(<McpSettings />);

    expect(screen.getByRole("heading", { name: "MCP 调用日志" })).toBeInTheDocument();
    const table = await screen.findByRole("table", { name: "MCP 调用日志" });
    expect(table).toBeInTheDocument();
    expect(within(table).getByText("add_comment")).toBeInTheDocument();
    expect(within(table).getByText("tools/list")).toBeInTheDocument();
    expect(within(table).getAllByText("—").length).toBeGreaterThan(0);
    expect(screen.getByText(/共 2 条/)).toBeInTheDocument();
  });

  it("AP-192: 请求固定带 mcp=true，默认按时间倒序取最近 24 小时", async () => {
    const fetchMock = vi.fn(async (input: any) => {
      if (String(input).startsWith("/api/logs")) return logsResponse();
      return { status: 405, text: async () => "" };
    });
    vi.stubGlobal("fetch", vi.fn(fetchMock));
    render(<McpSettings />);

    await screen.findByRole("table", { name: "MCP 调用日志" });
    const call = fetchMock.mock.calls.find((item: any[]) => String(item[0]).startsWith("/api/logs"));
    const query = new URLSearchParams(String(call![0]).split("?")[1]);
    expect(query.get("mcp")).toBe("true");
    expect(query.get("range")).toBe("24h");
    expect(query.get("sortBy")).toBe("time");
    expect(query.get("sortDir")).toBe("desc");
  });

  it("AP-192: 搜索工具名按关键字重新查询", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      if (String(input).startsWith("/api/logs")) return logsResponse();
      return { status: 405, text: async () => "" };
    }));
    render(<McpSettings />);
    await screen.findByRole("table", { name: "MCP 调用日志" });

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索 MCP 调用日志" }), { target: { value: "add_comment" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));

    await waitFor(() => {
      const call = (globalThis.fetch as any).mock.calls
        .filter((item: any[]) => String(item[0]).includes("search=add_comment"))
        .at(-1);
      expect(call).toBeTruthy();
    });
  });

  it("AP-192: 点击表头切换排序字段", async () => {
    vi.stubGlobal("fetch", vi.fn(async (input: any) => {
      if (String(input).startsWith("/api/logs")) return logsResponse();
      return { status: 405, text: async () => "" };
    }));
    render(<McpSettings />);
    await screen.findByRole("table", { name: "MCP 调用日志" });

    fireEvent.click(screen.getByRole("button", { name: "按MCP 工具排序" }));

    await waitFor(() => {
      const call = (globalThis.fetch as any).mock.calls
        .filter((item: any[]) => String(item[0]).includes("sortBy=mcptool"))
        .at(-1);
      expect(call).toBeTruthy();
    });
  });
});
