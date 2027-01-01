import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { apiRequest, authStorage } from "../api";
import { usePagedLogQuery } from "../hooks/use-paged-log-query";
import { useActiveTab } from "../lib/active-tab";
import { formatDateTime } from "../lib/format";
import { formatDuration } from "./api-performance-settings";
import { useConfirm } from "./confirm-provider";
import Modal from "./modal";

/** AP-158：设置页「MCP」菜单，说明 Agent 如何通过 MCP（Model Context Protocol）与 Agent Pilot 交互。 */
const TOOLS: { group: string; name: string; description: string }[] = [
  { group: "查询", name: "whoami", description: "查看当前 MCP 登录身份与可访问的项目列表。" },
  { group: "查询", name: "list_projects", description: "列出可见项目及其角色、各状态数量统计。" },
  { group: "查询", name: "get_project", description: "查看项目详情：工作流列（含列 id）、成员与我的角色。" },
  { group: "查询", name: "get_board", description: "查看看板：按工作流列分组的 issue 卡片。" },
  {
    group: "查询",
    name: "list_issues",
    description: "按关键词、类型、优先级、状态列、迭代、负责人筛选并分页查询 issue。",
  },
  { group: "查询", name: "get_issue", description: "按 issueKey 或 issueId 查看 issue 详情与评论、附件。" },
  { group: "查询", name: "list_comments", description: "查看 issue 的全部评论。" },
  { group: "查询", name: "list_sprints", description: "列出项目迭代及其状态与完成度统计。" },
  { group: "查询", name: "get_dashboard", description: "查看项目仪表盘统计。" },
  { group: "查询", name: "list_issue_history", description: "查看 issue 的变更历史。" },
  { group: "写入", name: "create_issue", description: "在指定项目创建 issue。" },
  { group: "写入", name: "update_issue", description: "按需修改 issue 字段，只更新显式传入的字段。" },
  { group: "写入", name: "move_issue", description: "把 issue 移动到指定状态列，可调整列内顺序。" },
  { group: "写入", name: "add_comment", description: "在 issue 下追加一条评论。" },
];

const DEFAULT_ORIGIN = "https://117.62.207.234:8482";
const MCP_ENDPOINT = "/api/mcp";

/** AP-192：MCP 调用日志面板的时间范围与表格列。 */
const LOG_RANGES = [
  { value: "1h", label: "最近 1 小时" },
  { value: "24h", label: "最近 24 小时" },
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
];

const LOG_COLUMNS: { key: string; label: string }[] = [
  { key: "time", label: "时间" },
  { key: "mcpmethod", label: "JSON-RPC 方法" },
  { key: "mcptool", label: "MCP 工具" },
  // AP-287：显示调用者身份（认证用户 + MCP 客户端标识）。
  { key: "caller", label: "调用者身份" },
  { key: "status", label: "状态码" },
  { key: "duration", label: "耗时" },
  // AP-247：展示每次 MCP 响应的字节数换算后的 KB 大小。
  { key: "responsebytes", label: "Response 大小（KB）" },
];

const LOG_PAGE_SIZE = 10;

/** AP-198：MCP 调用日志清理范围（删除该时间点之前的 MCP 记录，all 为全部清空）。 */
const LOG_CLEANUP_RANGES = [
  { value: "all", label: "全部日志" },
  { value: "24h", label: "24 小时前" },
  { value: "7d", label: "7 天前" },
  { value: "30d", label: "30 天前" },
];

type McpLogItem = {
  id: number;
  requestedAtUtc: string;
  statusCode: number;
  durationMs: number;
  responseBytes: number;
  succeeded: boolean;
  mcpMethod: string | null;
  mcpTool: string | null;
  callerIdentity?: string | null;
};

type McpLogPage = {
  items: McpLogItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

function logSortDir(key: string): "asc" | "desc" {
  return key === "time" || key === "status" || key === "duration" || key === "responsebytes" ? "desc" : "asc";
}

/** AP-247：把响应体字节数换算成 KB 展示（保留 1 位小数）。 */
function formatResponseKb(bytes: number | null | undefined): string {
  const value = typeof bytes === "number" && Number.isFinite(bytes) ? bytes : 0;
  return `${(value / 1024).toFixed(1)} KB`;
}

/** AP-272：轻量 JSON 代码高亮，避免为日志弹窗引入额外运行时依赖。 */
function highlightJson(text: string): ReactNode {
  const parts = text.split(/("(?:\\.|[^"\\])*"(?:\s*:)?|\b(?:true|false|null)\b|-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)/g);
  return parts.map((part, index) => {
    let className = "";
    if (/^"/.test(part)) className = /:\s*$/.test(part) ? "json-key" : "json-string";
    else if (/^(?:true|false|null)$/.test(part)) className = "json-literal";
    else if (/^-?\d/.test(part)) className = "json-number";
    return className ? (
      <span key={index} className={className}>
        {part}
      </span>
    ) : (
      part
    );
  });
}

function formatPayload(text: string | null | undefined): string {
  if (!text) return "（无正文）";
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
}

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
  { key: "whoami", label: "tools/call whoami 身份验证", status: "idle" },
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
  if (!notify) message.id = (Math.floor(performance.now() * 1000) % 1000000) + (Date.now() % 1000000);
  if (params !== undefined) message.params = params;
  const token = authStorage.token();
  const response = await fetch(MCP_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json, text/event-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(message),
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

/** AP-282：活跃 Agent 列表接口返回的单个 Agent（含心跳 / 当前任务 / 处理时长）。 */
type ActiveAgent = {
  id: number;
  name: string;
  agentType: string;
  status: string;
  currentIssueKey: string | null;
  currentIssueTitle: string | null;
  currentTask: string | null;
  workStartedAtUtc: string | null;
  durationSeconds: number;
  lastHeartbeatAtUtc: string;
  secondsSinceHeartbeat: number;
  nextHeartbeatDueAtUtc: string;
  heartbeatOverdue: boolean;
  overdueSeconds: number;
  pendingCommands: number;
};

type ActiveAgentList = {
  checkedAtUtc: string;
  heartbeatIntervalSeconds: number;
  total: number;
  activeCount: number;
  workingCount: number;
  idleCount: number;
  offlineCount: number;
  stoppedCount: number;
  agents: ActiveAgent[];
};

const ACTIVE_AGENT_REFRESH_MS = 5000;

const AGENT_STATUS_LABEL: Record<string, string> = {
  working: "工作中",
  idle: "空闲",
  offline: "离线",
  stopped: "已停止",
};

/** AP-282：把已处理秒数格式化为「x 小时 y 分」「y 分 z 秒」等易读文本。 */
function formatElapsed(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  if (seconds < 60) return `${seconds} 秒`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return seconds % 60 === 0 ? `${minutes} 分钟` : `${minutes} 分 ${seconds % 60} 秒`;
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? `${hours} 小时` : `${hours} 小时 ${minutes % 60} 分`;
}

/** AP-282：距上次上报的秒数展示（刚刚 / x 秒前 / x 分钟前 / x 小时前）。 */
function formatHeartbeatAgo(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  if (value < 5) return "刚刚";
  if (value < 60) return `${value} 秒前`;
  const minutes = Math.floor(value / 60);
  if (minutes < 60) return `${minutes} 分钟前`;
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} 小时前` : `${Math.floor(hours / 24)} 天前`;
}

/**
 * AP-282：MCP 服务页「活跃 Agent」列表。
 * 展示 Agent 通过 heartbeat 上报的状态、最后上报时间、名称与 ID、正在处理的工单 / 任务与已处理时长，
 * 每 5 秒（与心跳周期一致）自动刷新，便于确认哪些 Agent 正在工作、是否心跳超时。
 * AP-287：按管理员要求去掉「待领取指令」列。
 */
export function ActiveAgentsPanel() {
  const active = useActiveTab();
  const [data, setData] = useState<ActiveAgentList | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async (manual = false) => {
    if (manual) setRefreshing(true);
    try {
      const result = await apiRequest<ActiveAgentList>("/agents/active");
      setData(result);
      setError("");
    } catch (requestError) {
      setError((requestError as Error).message || "活跃 Agent 列表加载失败");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void load();
    // AP-330：页面不可见（隐藏/失焦）时暂停 5 秒轮询，恢复可见时重新立即加载。
    if (!active) return undefined;
    const timer = window.setInterval(() => {
      void load();
    }, ACTIVE_AGENT_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [load, active]);

  const agents = data?.agents ?? [];
  const intervalMinutes = Math.max(1, Math.round((data?.heartbeatIntervalSeconds ?? 300) / 60));

  return (
    <div className="api-performance-table-section active-agents-panel" id="settings-mcp-active-agents">
      <div className="api-performance-table-heading mcp-settings-heading">
        <div>
          <h3>活跃 Agent</h3>
          <span className="muted">
            Agent 通过 MCP <code>heartbeat</code> 每 {intervalMinutes} 分钟上报一次工作状态； 当前在线{" "}
            <b>{data?.activeCount ?? 0}</b> / 共 <b>{data?.total ?? 0}</b>
            （工作中 {data?.workingCount ?? 0} · 空闲 {data?.idleCount ?? 0} · 离线 {data?.offlineCount ?? 0} · 已停止{" "}
            {data?.stoppedCount ?? 0}）{data ? ` · 更新于 ${formatDateTime(data.checkedAtUtc)}` : ""}
          </span>
        </div>
        <div className="api-log-actions">
          <button
            type="button"
            className="button ghost small"
            disabled={loading || refreshing}
            onClick={() => void load(true)}
          >
            {refreshing ? "刷新中…" : "刷新"}
          </button>
        </div>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading && !data ? <p className="muted api-performance-loading">正在加载活跃 Agent…</p> : null}
      {!loading && !error && agents.length === 0 ? (
        <p className="empty-state api-performance-empty">暂无 Agent 上报过心跳。</p>
      ) : null}

      {agents.length > 0 ? (
        <div className="table-wrap">
          <table className="all-issues-table api-performance-table" aria-label="活跃 Agent 列表">
            <thead>
              <tr>
                <th>ID</th>
                <th>名称</th>
                <th>项目角色</th>
                <th>状态</th>
                <th>上报时间</th>
                <th>当前工单</th>
                <th>正在处理的任务</th>
                <th>已处理时长</th>
              </tr>
            </thead>
            <tbody>
              {agents.map((agent) => (
                <tr key={agent.id} data-testid={`active-agent-row-${agent.name}`}>
                  <td>{agent.id}</td>
                  <td>
                    <strong>{agent.name}</strong>
                  </td>
                  <td>{agent.agentType}</td>
                  <td>
                    <span className={`agent-status agent-status-${agent.status}`}>
                      {AGENT_STATUS_LABEL[agent.status] ?? agent.status}
                    </span>
                    {agent.heartbeatOverdue ? (
                      <span className="muted tiny"> 心跳超时 {formatElapsed(agent.overdueSeconds)}</span>
                    ) : null}
                  </td>
                  <td title={agent.lastHeartbeatAtUtc}>
                    {formatDateTime(agent.lastHeartbeatAtUtc)}
                    <span className="muted tiny">（{formatHeartbeatAgo(agent.secondsSinceHeartbeat)}）</span>
                  </td>
                  <td>
                    {agent.currentIssueKey ? (
                      <>
                        <a href={`/issues/${agent.currentIssueKey}`}>{agent.currentIssueKey}</a>
                        {agent.currentIssueTitle ? <div className="muted tiny">{agent.currentIssueTitle}</div> : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </td>
                  <td>{agent.currentTask || "—"}</td>
                  <td>{agent.status === "working" ? formatElapsed(agent.durationSeconds) : "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      <p className="muted tiny">
        最后上报时间按浏览器本地时区显示；超过 {intervalMinutes} 分钟没有心跳即判定为离线（心跳超时）。
      </p>
    </div>
  );
}

export default function McpSettings() {
  const origin = typeof window === "undefined" ? DEFAULT_ORIGIN : window.location.origin;
  const endpoint = `${origin}/api/mcp`;

  const clientConfig = useMemo(
    () =>
      JSON.stringify(
        {
          mcpServers: {
            "agent-pilot": {
              type: "http",
              url: endpoint,
              headers: { Authorization: "Bearer <accessToken>" },
            },
          },
        },
        null,
        2,
      ),
    [endpoint],
  );

  const verifyCommand =
    "curl -s -X POST " +
    endpoint +
    " \\\n" +
    '  -H "Authorization: Bearer $TOKEN" -H "Content-Type: application/json" \\\n' +
    '  -d \'{"jsonrpc":"2.0","id":1,"method":"tools/list","params":{}}\'';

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
        clientInfo: { name: "agent-pilot-settings", version: "1.0" },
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
      setSummary(`测试未全部通过：${message}`);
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
            Agent Pilot 内置 MCP（Model Context Protocol）服务端，Agent 可通过 MCP 工具直接读取与操作项目、看板、issue
            与评论。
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
              <td>
                <strong>端点</strong>
              </td>
              <td>
                <code>{endpoint}</code>（Streamable HTTP，JSON-RPC 2.0）
              </td>
            </tr>
            <tr>
              <td>
                <strong>认证</strong>
              </td>
              <td>
                与 REST API 相同的 <code>Authorization: Bearer &lt;accessToken&gt;</code>，工具以 token 所属用户身份执行
              </td>
            </tr>
            <tr>
              <td>
                <strong>权限</strong>
              </td>
              <td>遵循项目角色（Viewer &lt; Member &lt; Admin），只读工具任意角色可用，写入工具需要 Member 及以上</td>
            </tr>
            <tr>
              <td>
                <strong>协议方法</strong>
              </td>
              <td>
                <code>initialize</code>、<code>ping</code>、<code>tools/list</code>、<code>tools/call</code>；
                支持批量请求，通知类消息返回 202，<code>GET</code> / <code>DELETE</code> 返回 405。 服务端只实现真实的
                tools 能力，<code>resources/*</code> 与 <code>prompts/*</code> 等未实现方法返回 -32601 Method not
                found，不提供空壳占位结果
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <ActiveAgentsPanel />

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
                <td>
                  <code>{tool.name}</code>
                </td>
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
      <pre className="mcp-settings-code" role="group" aria-label="MCP 客户端配置示例">
        <code>{clientConfig}</code>
      </pre>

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
          <li key={step.key} className={`mcp-test-step mcp-test-${step.status}`}>
            <span className="mcp-test-label">{step.label}</span>
            <span className="mcp-test-badge">
              {step.status === "pass"
                ? "通过"
                : step.status === "fail"
                  ? "失败"
                  : step.status === "running"
                    ? "进行中"
                    : "待执行"}
            </span>
            {step.detail ? <span className="mcp-test-detail">{step.detail}</span> : null}
          </li>
        ))}
      </ol>
      {summary ? (
        <p className="mcp-test-summary" role="status">
          {summary}
        </p>
      ) : null}

      <div className="api-performance-table-heading mcp-settings-heading">
        <h3>快速验证</h3>
        <span className="muted">拿到 accessToken 后可直接调用</span>
      </div>
      <pre className="mcp-settings-code" role="group" aria-label="MCP 快速验证命令">
        <code>{verifyCommand}</code>
      </pre>
    </section>
  );
}

/**
 * AP-192：MCP 调用日志面板。
 * 后端把所有 /api/mcp 请求记录下来并解析出 JSON-RPC 方法与被调用的工具名，
 * 这里用 /api/logs?mcp=true 只看 MCP 调用，便于排查「哪个 Agent 在什么时候调了哪个工具」。
 */
export function McpCallLogs() {
  const [range, setRange] = useState("24h");
  const [cleanupRange, setCleanupRange] = useState("all");
  const [cleaning, setCleaning] = useState(false);
  const [cleanupMsg, setCleanupMsg] = useState("");
  const [selected, setSelected] = useState<McpLogItem | null>(null);
  const [payload, setPayload] = useState<{ requestBody: string | null; responseBody: string | null } | null>(null);
  const [payloadLoading, setPayloadLoading] = useState(false);
  const [payloadError, setPayloadError] = useState("");
  const confirm = useConfirm();
  // AP-277：搜索、排序、分页与刷新逻辑统一走 usePagedLogQuery（MCP 调用日志每页固定 10 条）。
  const {
    data,
    loading,
    error,
    search,
    setSearch,
    page,
    setPage,
    sortBy,
    sortDir,
    toggleSort,
    sortIndicator,
    submitSearch,
    reload,
  } = usePagedLogQuery<McpLogPage>("/logs", {
    defaultSortDir: logSortDir,
    initialSortBy: "time",
    fixedPageSize: LOG_PAGE_SIZE,
    filters: { range, mcp: "true" },
  });

  const openPayload = async (item: McpLogItem) => {
    setSelected(item);
    setPayload(null);
    setPayloadError("");
    setPayloadLoading(true);
    try {
      setPayload(
        await apiRequest<{ requestBody: string | null; responseBody: string | null }>(`/logs/${item.id}/payload`),
      );
    } catch (requestError) {
      setPayloadError((requestError as Error).message || "详情加载失败");
    } finally {
      setPayloadLoading(false);
    }
  };

  // AP-198：按所选范围清理 MCP 调用日志（mcp=true 只删 MCP 记录），删除前二次确认，完成后提示条数并刷新列表。
  const cleanupLogs = async () => {
    const label = LOG_CLEANUP_RANGES.find((item) => item.value === cleanupRange)?.label ?? cleanupRange;
    const ok = await confirm({
      message: `确定删除「${label}」的 MCP 调用日志？删除后不可恢复，普通 API 日志不受影响。`,
      danger: true,
      confirmLabel: "确认清理",
    });
    if (!ok) return;
    setCleaning(true);
    setCleanupMsg("");
    try {
      const result = await apiRequest<{ deleted: number }>(`/logs?range=${encodeURIComponent(cleanupRange)}&mcp=true`, {
        method: "DELETE",
      });
      setCleanupMsg(`已清理 ${result.deleted} 条 MCP 调用日志`);
      setPage(1);
      reload();
    } catch (cleanupError) {
      setCleanupMsg((cleanupError as Error).message || "清理失败，请稍后重试");
    } finally {
      setCleaning(false);
    }
  };

  const items = data?.items ?? [];
  const currentPage = data?.page ?? page;
  const totalPages = data?.totalPages ?? 1;

  return (
    <div className="api-performance-table-section mcp-call-logs" id="settings-mcp-logs">
      <div className="api-performance-table-heading mcp-settings-heading">
        <div>
          <h3>MCP 调用日志</h3>
          <span className="muted">记录每一次 MCP 请求的 JSON-RPC 方法与被调用的工具，便于排查 Agent 的实际操作。</span>
        </div>
        <div className="api-log-actions">
          <label>
            <span className="sr-only">MCP 日志清理范围</span>
            <select
              aria-label="MCP 日志清理范围"
              value={cleanupRange}
              onChange={(event) => setCleanupRange(event.target.value)}
            >
              {LOG_CLEANUP_RANGES.map((item) => (
                <option key={item.value} value={item.value}>
                  清理{item.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button ghost small" disabled={loading || cleaning} onClick={cleanupLogs}>
            {cleaning ? "正在清理…" : "清理日志"}
          </button>
          <label>
            <span className="sr-only">日志时间范围</span>
            <select
              aria-label="MCP 日志时间范围"
              value={range}
              onChange={(event) => {
                setRange(event.target.value);
                setPage(1);
              }}
            >
              {LOG_RANGES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button ghost small" disabled={loading} onClick={reload}>
            {loading ? "正在加载…" : "刷新日志"}
          </button>
        </div>
      </div>

      {cleanupMsg ? (
        <p className="notice api-log-cleanup-msg" role="status">
          {cleanupMsg}
        </p>
      ) : null}

      <div className="api-performance-toolbar">
        <form className="api-performance-search" onSubmit={submitSearch}>
          <input
            type="search"
            value={search}
            aria-label="搜索 MCP 调用日志"
            placeholder="搜索工具名、方法或调用者，如 add_comment"
            onChange={(event) => setSearch(event.target.value)}
          />
          <button type="submit" className="button ghost small" disabled={loading}>
            搜索
          </button>
        </form>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <p className="muted api-performance-loading">正在加载 MCP 调用日志…</p> : null}
      {!loading && !error && items.length === 0 ? (
        <p className="empty-state api-performance-empty">当前条件下暂无 MCP 调用日志。</p>
      ) : null}

      {items.length > 0 ? (
        <>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="MCP 调用日志">
              <thead>
                <tr>
                  {LOG_COLUMNS.map((column) => (
                    <th
                      key={column.key}
                      aria-sort={sortBy === column.key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}
                    >
                      <button
                        type="button"
                        className={`th-sort${sortBy === column.key ? " active" : ""}`}
                        aria-label={`按${column.label}排序`}
                        onClick={() => toggleSort(column.key)}
                      >
                        {column.label}
                        <span aria-hidden="true">{sortIndicator(column.key)}</span>
                      </button>
                    </th>
                  ))}
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id}>
                    <td title={item.requestedAtUtc}>{formatDateTime(item.requestedAtUtc)}</td>
                    <td>
                      <code>{item.mcpMethod || "—"}</code>
                    </td>
                    <td>
                      <code>{item.mcpTool || "—"}</code>
                    </td>
                    <td title={item.callerIdentity || undefined}>{item.callerIdentity || "—"}</td>
                    <td>
                      <span className={`api-log-status ${item.succeeded ? "ok" : "failed"}`}>{item.statusCode}</span>
                    </td>
                    <td>{formatDuration(item.durationMs)}</td>
                    <td title={`${item.responseBytes ?? 0} 字节`}>{formatResponseKb(item.responseBytes)}</td>
                    <td>
                      <button type="button" className="button ghost small" onClick={() => void openPayload(item)}>
                        查看请求 / 响应
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="api-performance-pagination">
            <span>
              共 {data?.total ?? 0} 条 · 第 {currentPage} / {totalPages} 页
            </span>
            <button
              type="button"
              className="button ghost small"
              disabled={loading || currentPage <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              上一页
            </button>
            <button
              type="button"
              className="button ghost small"
              disabled={loading || currentPage >= totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </button>
          </div>
        </>
      ) : null}
      {selected ? (
        <Modal
          title="MCP 调用详情"
          subtitle={`${selected.mcpMethod || "—"} · ${selected.mcpTool || "无工具"} · ${formatDateTime(selected.requestedAtUtc)}`}
          onClose={() => setSelected(null)}
          extraWide
        >
          {payloadLoading ? <p className="muted">正在加载请求与响应…</p> : null}
          {payloadError ? (
            <p className="form-error" role="alert">
              {payloadError}
            </p>
          ) : null}
          {payload ? (
            <div className="mcp-payload-detail">
              <section>
                <h3>Request</h3>
                <pre className="mcp-settings-code" role="group" aria-label="MCP 请求正文">
                  <code>{highlightJson(formatPayload(payload.requestBody))}</code>
                </pre>
              </section>
              <section>
                <h3>Response</h3>
                <pre className="mcp-settings-code" role="group" aria-label="MCP 响应正文">
                  <code>{highlightJson(formatPayload(payload.responseBody))}</code>
                </pre>
              </section>
            </div>
          ) : null}
        </Modal>
      ) : null}
    </div>
  );
}
