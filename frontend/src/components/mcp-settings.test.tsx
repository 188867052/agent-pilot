import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import McpSettings from "./mcp-settings";

const TOKEN_KEY = "jl_token";

function rpcResponses(order: string[]) {
  return async (input: any, init?: any): Promise<any> => {
    const body = JSON.parse(String(init?.body ?? "{}"));
    const method = body.method;
    if (order.includes("fail_" + method)) {
      return { status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, error: { code: -32603, message: "服务端异常" } }) };
    }
    if (method === "initialize") {
      return { status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { protocolVersion: "2024-11-05", serverInfo: { name: "agent-pilot", version: "1.0" }, capabilities: { tools: {} } } }) };
    }
    if (method === "notifications/initialized") {
      return { status: 202, text: async () => "" };
    }
    if (method === "tools/list") {
      const tools = ["whoami", "list_projects", "get_project", "get_board", "list_issues", "get_issue", "list_comments", "list_sprints", "get_dashboard", "list_issue_history", "create_issue", "update_issue", "move_issue", "add_comment"]
        .map((name) => ({ name, description: name, inputSchema: { type: "object" } }));
      return { status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools } }) };
    }
    if (method === "tools/call") {
      const payload = JSON.stringify({ user: { id: 7, email: "agent@sso.com", name: "Agent" } });
      return { status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { content: [{ type: "text", text: payload }], isError: false } }) };
    }
    return { status: 405, text: async () => "" };
  };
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
    const methods = fetchMock.mock.calls.map((call) => JSON.parse(String(call[1]?.body)).method);
    expect(methods).toEqual(["initialize", "notifications/initialized", "tools/list", "tools/call"]);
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
    vi.stubGlobal("fetch", vi.fn(async (_input: any, init?: any) => {
      const body = JSON.parse(String(init?.body ?? "{}"));
      if (body.method === "initialize") {
        return { status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { serverInfo: { name: "agent-pilot", version: "1.0" } } }) };
      }
      if (body.method === "notifications/initialized") return { status: 202, text: async () => "" };
      return { status: 200, text: async () => JSON.stringify({ jsonrpc: "2.0", id: body.id, result: { tools: [{ name: "whoami" }] } }) };
    }));
    render(<McpSettings />);

    fireEvent.click(screen.getByRole("button", { name: "一键测试" }));

    expect(await screen.findByRole("status")).toHaveTextContent("缺少工具：list_projects");
  });
});
