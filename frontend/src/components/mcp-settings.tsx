import { useMemo, useState } from "react";
import { authStorage } from "../api";

/** AP-158：设置页「MCP」菜单，说明 Agent 如何通过 MCP（Model Context Protocol）与 Agent Pilot 交互。 */
const TOOLS: { group: string; name: string; description: string }[] = [
  { group: "查询", name: "whoami", description: "查看当前 MCP 登录身份与可访问的项目列表。" },
  { group: "查询", name: "list_projects", description: "列出可见项目及其角色、各状态数量统计。" },
  { group: "查询", name: "get_project", description: "查看项目详情：工作流列（含列 id）、成员与我的角色。" },
  { group: "查询", name: "get_board", description: "查看看板：按工作流列分组的 issue 卡片。" },
  { group: "查询", name: "list_issues", description: "按关键词、类型、优先级、状态列、迭代、负责人筛选并分页查询 issue。" },
  { group: "查询", name: "get_issue", description: "按 issueKey 或 issueId 查看 issue 详情与评论、附件。" },
  { group: "查询", name: "list_comments", description: "查看 issue 的全部评论。" },
  { group: "查询", name: "list_sprints", description: "列出项目迭代及其状态与完成度统计。" },
  { group: "查询", name: "get_dashboard", description: "查看项目仪表盘统计。" },
  { group: "查询", name: "list_issue_history", description: "查看 issue 的变更历史。" },
  { group: "写入", name: "create_issue", description: "在指定项目创建 issue。" },
  { group: "写入", name: "update_issue", description: "按需修改 issue 字段，只更新显式传入的字段。" },
  { group: "写入", name: "move_issue", description: "把 issue 移动到指定状态列，可调整列内顺序。" },
  { group: "写入", name: "add_comment", description: "在 issue 下追加一条评论。" }
];

const DEFAULT_ORIGIN = "http://122.51.32.81:8082";
const MCP_ENDPOINT = "/api/mcp";

/** AP-185：一键测试的期望工具清单（服务端应全部提供）。 */
const EXPECTED_TOOLS = TOOLS.map((tool) => tool.name);

type TestStatus = "idle" | "running" | "pass" | "fail";

interface TestStep {
  key: string;
  label: string;
  status: TestStatus;
  detail?: string;
}

const INITIAL_STEPS: TestStep[] = [
  { key: "initialize", label: "initialize 握手", status: "idle" },
  { key: "initialized", label: "notifications/initialized 通知（202）", status: "idle" },
  { key: "tools_list", label: "tools/list 工具发现", status: "idle" },
  { key: "whoami", label: "tools/call whoami 身份验证", status: "idle" }
];

interface RpcResponse {
  status: number;
  body: any;
}

/** AP-185：测试步骤失败时携带步骤标识。 */
class StepError extends Error {
  stepKey: string;
  constructor(stepKey: string, message: string) {
    super(message);
    this.stepKey = stepKey;
    this.name = "StepError";
  }
}

/** 直接按 MCP 协议（JSON-RPC 2.0 + Bearer token）向 /api/mcp 发送一条消息。 */
async function rpcCall(method: string, params?: Record<string, unknown>, notify = false): Promise<RpcResponse> {
  const message: Record<string, unknown> = { jsonrpc: "2.0", method };
  if (!notify) message.id = Math.floor(performance.now() * 1000) % 1000000 + Date.now() % 1000000;
  if (params !== undefined) message.params = params;
  const token = authStorage.token();
  const response = await fetch(MCP_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {})
    },
    body: JSON.stringify(message)
  });
  const text = await response.text();
  let body: any = null;
  if (text.trim()) {
    try {
      body = JSON.parse(text);
    } catch {
      body = { _raw: text };
    }
  }
  return { status: response.status, body };
}

function extractText(result: any): string {
  const texts = (result?.content ?? [])
    .filter((part: any) => part?.type === "text")
    .map((part: any) => part.text ?? "");
  return texts.join("\n");
}

export default function McpSettings() {
  const origin = typeof window === "undefined" ? DEFAULT_ORIGIN : window.location.origin;
  const endpoint = origin + "/api/mcp";

  const clientConfig = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "agent-pilot": {
              type: "http",
              url: endpoint,
              headers: { Authorization: "Bearer <accessToken>" }
            }
          }
        },
        null,
        2
      ),
    [endpoint]
  );

  const verifyCommand =
    "curl -s -X POST " + endpoint + " \\\n" +
    "  -H \"Authorization: Bearer $TOKEN\" -H \"Content-Type: application/json\" \\\n" +
    "  -d '{\"jsonrpc\":\"2.0\",\"id\":1,\"method\":\"tools/list\",\"params\":{}}'";

  // AP-185：一键测试状态
  const [steps, setSteps] = useState<TestStep[]>(INITIAL_STEPS);
  const [testing, setTesting] = useState(false);
  const [summary, setSummary] = useState("");

  const patchStep = (key: string, patch: Partial<TestStep>) => {
    setSteps((prev) => prev.map((step) => (step.key === key ? { ...step, ...patch } : step)));
  };

  async function runTest() {
    setTesting(true);
    setSummary("");
    setSteps(INITIAL_STEPS.map((step) => ({ ...step, status: "running" as TestStatus })));
    try {
      // 1. initialize
      const init = await rpcCall("initialize", {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "agent-pilot-settings", version: "1.0" }
      });
      if (init.status !== 200 || init.body?.error || !init.body?.result?.serverInfo) {
        throw new StepError("initialize", init.body?.error?.message || `HTTP ${init.status}`);
      }
      const server = init.body.result.serverInfo;
      patchStep("initialize", { status: "pass", detail: `${server.name ?? "MCP"} ${server.version ?? ""}`.trim() });

      // 2. notifications/initialized → 期望 202
      const notified = await rpcCall("notifications/initialized", {}, true);
      if (notified.status !== 202) {
        throw new StepError("initialized", `期望 202，实际 ${notified.status}`);
      }
      patchStep("initialized", { status: "pass", detail: "HTTP 202 Accepted" });

      // 3. tools/list
      const listed = await rpcCall("tools/list", {});
      if (listed.status !== 200 || listed.body?.error) {
        throw new StepError("tools_list", listed.body?.error?.message || `HTTP ${listed.status}`);
      }
      const names: string[] = (listed.body?.result?.tools ?? []).map((tool: any) => tool.name);
      const missing = EXPECTED_TOOLS.filter((name) => !names.includes(name));
      if (missing.length > 0) {
        throw new StepError("tools_list", `缺少工具：${missing.join("、")}`);
      }
      patchStep("tools_list", { status: "pass", detail: `共 ${names.length} 个工具，覆盖全部预期能力` });

      // 4. tools/call whoami（只读工具，任何角色可用）
      const called = await rpcCall("tools/call", { name: "whoami", arguments: {} });
      if (called.status !== 200 || called.body?.error || called.body?.result?.isError) {
        const msg = called.body?.error?.message || extractText(called.body?.result) || `HTTP ${called.status}`;
        throw new StepError("whoami", msg);
      }
      let email = "";
      try {
        email = JSON.parse(extractText(called.body.result))?.user?.email ?? "";
      } catch {
        email = "";
      }
      patchStep("whoami", { status: "pass", detail: email ? `身份 ${email}` : "调用成功" });
      setSummary("全部通过：MCP 链路可用，配置中的端点与令牌即可直接接入。");
    } catch (error) {
      const stepError = error as StepError;
      const message = stepError instanceof StepError ? stepError.message : "网络请求失败，请确认已登录且服务可达";
      setSteps((prev) => {
        const failedIndex = prev.findIndex((step) => step.status === "running");
        return prev.map((step, index) => {
          if (index === failedIndex) return { ...step, status: "fail", detail: message };
          if (index > failedIndex && step.status === "running") return { ...step, status: "idle" };
          return step;
        });
      });
      setSummary("测试未全部通过：" + message);
    } finally {
      setTesting(false);
    }
  }

  return (
    <section className="panel nav-settings-panel mcp-settings" id="settings-mcp" aria-label="MCP">
      <div className="api-performance-heading">
        <div>
          <h2>MCP 服务（Agent 接入）</h2>
          <p className="muted">
            Agent Pilot 内置 MCP（Model Context Protocol）服务端，Agent 可通过 MCP 工具直接读取与操作项目、看板、issue 与评论。
          </p>
        </div>
      </div>

      <div className="table-wrap">
        <table className="all-issues-table" aria-label="MCP 服务信息">
          <thead>
            <tr>
              <th>项目</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><strong>端点</strong></td>
              <td><code>{endpoint}</code>（Streamable HTTP，JSON-RPC 2.0）</td>
            </tr>
            <tr>
              <td><strong>认证</strong></td>
              <td>与 REST API 相同的 <code>Authorization: Bearer &lt;accessToken&gt;</code>，工具以 token 所属用户身份执行</td>
            </tr>
            <tr>
              <td><strong>权限</strong></td>
              <td>遵循项目角色（Viewer &lt; Member &lt; Admin），只读工具任意角色可用，写入工具需要 Member 及以上</td>
            </tr>
            <tr>
              <td><strong>协议方法</strong></td>
              <td>
                <code>initialize</code>、<code>ping</code>、<code>tools/list</code>、<code>tools/call</code>；
                支持批量请求，通知类消息返回 202，<code>GET</code> / <code>DELETE</code> 返回 405。
                服务端只实现真实的 tools 能力，<code>resources/*</code> 与 <code>prompts/*</code> 等未实现方法返回 -32601 Method not found，不提供空壳占位结果
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div className="api-performance-table-heading mcp-settings-heading">
        <h3>可用工具</h3>
        <span className="muted">共 {TOOLS.length} 个</span>
      </div>
      <div className="table-wrap">
        <table className="all-issues-table" aria-label="MCP 工具">
          <thead>
            <tr>
              <th>工具</th>
              <th>类型</th>
              <th>说明</th>
            </tr>
          </thead>
          <tbody>
            {TOOLS.map((tool) => (
              <tr key={tool.name}>
                <td><code>{tool.name}</code></td>
                <td>{tool.group}</td>
                <td>{tool.description}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <div className="api-performance-table-heading mcp-settings-heading">
        <h3>MCP 客户端配置</h3>
        <span className="muted">支持 HTTP MCP 的客户端可直接接入</span>
      </div>
      <pre className="mcp-settings-code" aria-label="MCP 客户端配置示例"><code>{clientConfig}</code></pre>

      <div className="api-performance-table-heading mcp-settings-heading">
        <div>
          <h3>连通性测试</h3>
          <span className="muted">使用当前登录令牌，按 MCP 协议逐项验证服务端能力</span>
        </div>
        <div className="api-log-actions">
          <button type="button" className="button ghost small" disabled={testing} onClick={runTest}>
            {testing ? "正在测试…" : "一键测试"}
          </button>
        </div>
      </div>
      <ol className="mcp-test-steps" aria-label="MCP 测试步骤">
        {steps.map((step) => (
          <li key={step.key} className={"mcp-test-step mcp-test-" + step.status}>
            <span className="mcp-test-label">{step.label}</span>
            <span className="mcp-test-badge">
              {step.status === "pass" ? "通过" : step.status === "fail" ? "失败" : step.status === "running" ? "进行中" : "待执行"}
            </span>
            {step.detail ? <span className="mcp-test-detail">{step.detail}</span> : null}
          </li>
        ))}
      </ol>
      {summary ? <p className="mcp-test-summary" role="status">{summary}</p> : null}

      <div className="api-performance-table-heading mcp-settings-heading">
        <h3>快速验证</h3>
        <span className="muted">拿到 accessToken 后可直接调用</span>
      </div>
      <pre className="mcp-settings-code" aria-label="MCP 快速验证命令"><code>{verifyCommand}</code></pre>
    </section>
  );
}
