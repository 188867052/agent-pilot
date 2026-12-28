import { FormEvent, useEffect, useRef, useState } from "react";
import { apiRequest } from "../api";
import { parseServerDate } from "../lib/format";
import { usePagedLogQuery } from "../hooks/use-paged-log-query";

type AgentItem = {
  id: number;
  name: string;
  agentType: string;
  status: string;
  currentIssueKey: string | null;
  currentTask: string | null;
  workStartedAtUtc: string | null;
  durationSeconds: number;
  lastHeartbeatAtUtc: string;
  updatedAtUtc: string;
  pendingCommands: number;
};

type AgentCommandItem = {
  id: number;
  agentName: string;
  commandType: string;
  message: string | null;
  status: string;
  createdByUserId: number | null;
  createdAtUtc: string;
  consumedAtUtc: string | null;
  completedAtUtc: string | null;
  result: string | null;
};

/** AP-279：Agent 指令记录分页响应。 */
type AgentCommandPage = {
  items: AgentCommandItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

/** AP-261：WorkBuddy 开放平台对接配置状态（服务端不回传 client_secret / access_token）。 */
type WorkBuddyConfig = {
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  authorized: boolean;
  openId: string | null;
  tokenExpiresAtUtc: string | null;
  lastError: string | null;
  online: boolean | null;
  apiBaseUrl: string;
  requiredScope: string;
  callbackPath: string;
  localApiBaseUrl: string;
  hasLocalApiToken: boolean;
  localApiOnline: boolean | null;
};

type WorkBuddySendResult = {
  success: boolean;
  messageId: string | null;
  error: string | null;
  commandId: number | null;
  requestId: string | null;
  mode: string | null;
  queued: boolean;
  result: string | null;
};

const AGENT_STATUS_LABEL: Record<string, string> = {
  working: "工作中",
  idle: "空闲",
  stopped: "已停止",
  offline: "离线"
};

const COMMAND_TYPE_LABEL: Record<string, string> = {
  start: "开始工作",
  stop: "结束工作",
  instruction: "发送指令"
};

const COMMAND_STATUS_LABEL: Record<string, string> = {
  pending: "待领取",
  delivered: "已领取",
  done: "已完成",
  failed: "失败"
};

/** AP-279：Agent 指令记录列（key 非空即支持点击表头排序；内容 / 结果列不参与排序）。 */
const COMMAND_COLUMNS: { key: string | null; label: string }[] = [
  { key: "createdAt", label: "时间" },
  { key: "agent", label: "Agent" },
  { key: "commandType", label: "指令类型" },
  { key: null, label: "内容" },
  { key: "status", label: "状态" },
  { key: null, label: "结果" }
];

function commandDefaultSortDir(key: string): "asc" | "desc" {
  return key === "createdAt" ? "desc" : "asc";
}

function formatDuration(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const rest = seconds % 60;
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${pad(hours)}:${pad(minutes)}:${pad(rest)}`;
}

function formatClock(iso: string | null): string {
  const date = parseServerDate(iso);
  if (!date) return "—";
  return date.toLocaleString("zh-CN", { hour12: false });
}

/** AP-211 / AP-261：全局设置「Agent 管理」：查看 Agent 状态、当前任务与实时处理时长，登记 Agent、开始/结束工作并发送指令；对接 WorkBuddy 开放平台，向本机 WorkBuddy 下发任务指令。 */
export default function AgentManagementSettings() {
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [registerName, setRegisterName] = useState("");
  const [registerType, setRegisterType] = useState("WorkBuddy");
  const [commandAgent, setCommandAgent] = useState("");
  const [commandType, setCommandType] = useState("instruction");
  const [commandMessage, setCommandMessage] = useState("");
  const [wbConfig, setWbConfig] = useState<WorkBuddyConfig | null>(null);
  const [wbClientId, setWbClientId] = useState("");
  const [wbClientSecret, setWbClientSecret] = useState("");
  const [wbRedirectUri, setWbRedirectUri] = useState("");
  const [wbLocalApiBaseUrl, setWbLocalApiBaseUrl] = useState("");
  const [wbLocalApiToken, setWbLocalApiToken] = useState("");
  const [wbTask, setWbTask] = useState("");
  const messageInputRef = useRef<HTMLInputElement>(null);

  // AP-279：Agent 指令记录改为服务端分页查询（关键词搜索 + 表头排序 + 分页 + 刷新），复用 AP-277 的 usePagedLogQuery。
  const {
    data: commandPage,
    loading: commandsLoading,
    error: commandsError,
    search: commandSearch,
    setSearch: setCommandSearch,
    page: commandPageNo,
    setPage: setCommandPage,
    pageSize: commandPageSize,
    changePageSize: changeCommandPageSize,
    sortBy: commandSortBy,
    sortDir: commandSortDir,
    toggleSort: toggleCommandSort,
    sortIndicator: commandSortIndicator,
    submitSearch: submitCommandSearch,
    reload: reloadCommands
  } = usePagedLogQuery<AgentCommandPage>("/agents/commands/paged", {
    defaultSortDir: commandDefaultSortDir,
    initialSortBy: "createdAt",
    initialPageSize: 20
  });
  const commands = commandPage?.items ?? [];

  const applyWorkBuddyConfig = (config: WorkBuddyConfig) => {
    setWbConfig(config);
    setWbClientId(config.clientId ?? "");
    setWbRedirectUri(config.redirectUri ?? "");
    setWbLocalApiBaseUrl(config.localApiBaseUrl ?? "");
  };

  // AP-261：仅首次进入与手动刷新时读取 WorkBuddy 对接配置（服务端会实时查询本机在线状态），不随 5 秒轮询重复请求。
  useEffect(() => {
    const controller = new AbortController();
    void (async () => {
      try {
        const config = await apiRequest<WorkBuddyConfig>("/workbuddy/config", { signal: controller.signal });
        if (!controller.signal.aborted && config) applyWorkBuddyConfig(config);
      } catch {
        // WorkBuddy 对接配置读取失败不影响 Agent 管理主视图。
      }
    })();
    return () => controller.abort();
  }, [reloadTick]);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        const agentList = await apiRequest<AgentItem[]>("/agents", { signal: controller.signal });
        if (!active) return;
        setAgents(agentList ?? []);
        setError("");
      } catch (requestError) {
        if (!active || (requestError as Error).name === "AbortError") return;
        setError((requestError as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [reloadTick]);

  // AP-279：指令记录与 Agent 状态同频（5 秒）刷新当前页，保留搜索关键词、排序与页码。
  useEffect(() => {
    const timer = window.setInterval(() => reloadCommands(), 5000);
    return () => window.clearInterval(timer);
  }, [reloadCommands]);

  useEffect(() => {
    if (agents.length === 0) {
      if (commandAgent) setCommandAgent("");
      return;
    }
    if (!commandAgent || !agents.some((agent) => agent.name === commandAgent)) {
      setCommandAgent(agents[0].name);
    }
  }, [agents, commandAgent]);

  const runAction = async (key: string, action: () => Promise<unknown>, successText: string) => {
    setBusy(key);
    setError("");
    setNotice("");
    try {
      await action();
      if (successText) setNotice(successText);
      setReloadTick((tick) => tick + 1);
      reloadCommands();
    } catch (actionError) {
      setError((actionError as Error).message);
    } finally {
      setBusy("");
    }
  };

  const registerAgent = (event: FormEvent) => {
    event.preventDefault();
    const name = registerName.trim();
    if (!name) {
      setError("请填写 Agent 名称。");
      return;
    }
    const agentType = registerType.trim() || "General";
    void runAction("register", async () => {
      await apiRequest("/agents", { method: "POST", body: JSON.stringify({ name, agentType }) });
      setRegisterName("");
    }, `已登记 Agent：${name}`);
  };

  const sendCommand = (agentName: string, type: string, message?: string) => {
    if (!agentName) {
      setError("请先选择 Agent。");
      return;
    }
    const text = (message ?? "").trim();
    if (type === "instruction" && !text) {
      setError("请填写要发送给 Agent 的指令内容。");
      return;
    }
    const label = COMMAND_TYPE_LABEL[type] ?? type;
    void runAction(`cmd:${agentName}:${type}`, async () => {
      await apiRequest("/agents/commands", {
        method: "POST",
        body: JSON.stringify({ agentName, commandType: type, message: text })
      });
      if (type === "instruction") setCommandMessage("");
    }, `已向 ${agentName} 下发指令：${label}`);
  };

  const submitCommand = (event: FormEvent) => {
    event.preventDefault();
    sendCommand(commandAgent, commandType, commandMessage);
  };

  const focusInstruction = (agentName: string) => {
    setCommandAgent(agentName);
    setCommandType("instruction");
    messageInputRef.current?.focus();
  };

  const saveWorkBuddyConfig = (event: FormEvent) => {
    event.preventDefault();
    const clientId = wbClientId.trim();
    const clientSecret = wbClientSecret.trim();
    const localApiBaseUrl = wbLocalApiBaseUrl.trim();
    const localApiToken = wbLocalApiToken.trim();
    if (!clientId && !localApiBaseUrl) {
      setError("请填写本机任务 API 地址（frp 入口），或填写 WorkBuddy 开放平台的 Client ID。");
      return;
    }
    if (clientId && !wbConfig?.hasClientSecret && !clientSecret) {
      setError("请填写 WorkBuddy 开放平台的 Client Secret。");
      return;
    }
    if (localApiBaseUrl && !wbConfig?.hasLocalApiToken && !localApiToken) {
      setError("请填写本机任务 API 的访问令牌。");
      return;
    }
    void runAction("wb:config", async () => {
      const saved = await apiRequest<WorkBuddyConfig>("/workbuddy/config", {
        method: "PUT",
        body: JSON.stringify({
          clientId,
          clientSecret,
          redirectUri: wbRedirectUri.trim(),
          localApiBaseUrl,
          localApiToken
        })
      });
      applyWorkBuddyConfig(saved);
      setWbClientSecret("");
      setWbLocalApiToken("");
    }, "已保存 WorkBuddy 本机任务配置");
  };

  const startWorkBuddyAuthorize = () => {
    void runAction("wb:authorize", async () => {
      const result = await apiRequest<{ authorizeUrl: string }>("/workbuddy/authorize-url", { method: "POST" });
      window.open(result.authorizeUrl, "_blank", "noopener,noreferrer");
    }, "已生成 WorkBuddy 授权链接，请在新窗口完成授权后返回本页");
  };

  const sendWorkBuddyTask = (event: FormEvent) => {
    event.preventDefault();
    const content = wbTask.trim();
    if (!content) {
      setError("请填写要发送给本机 WorkBuddy 的任务指令。");
      return;
    }
    void runAction("wb:send", async () => {
      const result = await apiRequest<WorkBuddySendResult>("/workbuddy/send", {
        method: "POST",
        body: JSON.stringify({ content })
      });
      setWbTask("");
      if (result.queued) {
        setNotice(`frp 通道不可用，已进入数据库队列等待本机 worker 领取执行（指令 #${result.commandId ?? "—"}）`);
      } else if (result.mode === "frp") {
        setNotice(`已通过 frp 在本机执行（指令 #${result.commandId ?? "—"}）：${(result.result ?? "").slice(0, 120)}`);
      } else {
        setNotice(`已发送到本机 WorkBuddy（message_id: ${result.messageId ?? "—"}）`);
      }
    }, "");
  };

  const count = (status: string) => agents.filter((agent) => agent.status === status).length;
  const pendingTotal = commandersPending(agents);

  return (
    <section className="panel nav-settings-panel agent-management" id="settings-agent-management" aria-label="Agent 管理">
      <div className="api-performance-heading">
        <div>
          <h2>Agent 管理</h2>
          <p className="muted">
            查看 Agent 在线状态、当前处理工单/任务与实时处理时长，并可在页面上登记 Agent、操作开始/结束工作、发送指令；Agent 通过 MCP 工具上报状态并拉取确认指令。
          </p>
        </div>
        <div className="api-log-actions">
          <button type="button" className="button ghost small" disabled={loading} onClick={() => setReloadTick((tick) => tick + 1)}>刷新状态</button>
        </div>
      </div>

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {notice ? <p className="muted" role="status">{notice}</p> : null}

      <div className="agent-mgmt-summary" aria-label="Agent 状态汇总">
        <span className="agent-mgmt-chip">Agent 总数 <b>{agents.length}</b></span>
        <span className="agent-mgmt-chip agent-mgmt-chip-working">工作中 <b>{count("working")}</b></span>
        <span className="agent-mgmt-chip agent-mgmt-chip-idle">空闲 <b>{count("idle")}</b></span>
        <span className="agent-mgmt-chip agent-mgmt-chip-offline">离线 / 已停止 <b>{count("offline") + count("stopped")}</b></span>
        <span className="agent-mgmt-chip">待处理指令 <b>{pendingTotal}</b></span>
      </div>

      <form className="agent-mgmt-toolbar" aria-label="登记 Agent" onSubmit={registerAgent}>
        <label className="agent-mgmt-field">
          新 Agent 名称
          <input
            aria-label="新 Agent 名称"
            value={registerName}
            maxLength={120}
            placeholder="如 Work Buddy"
            onChange={(event) => setRegisterName(event.target.value)}
          />
        </label>
        <label className="agent-mgmt-field">
          Agent 类型
          <input
            aria-label="新 Agent 类型"
            value={registerType}
            maxLength={40}
            placeholder="WorkBuddy / 千问Go / Cloud"
            onChange={(event) => setRegisterType(event.target.value)}
          />
        </label>
        <button type="submit" className="button primary small" disabled={busy === "register"}>登记 Agent</button>
      </form>

      <form className="agent-mgmt-toolbar" aria-label="发送 Agent 指令" onSubmit={submitCommand}>
        <label className="agent-mgmt-field">
          目标 Agent
          <select aria-label="选择 Agent" value={commandAgent} onChange={(event) => setCommandAgent(event.target.value)}>
            {agents.length === 0 ? <option value="">暂无 Agent</option> : null}
            {agents.map((agent) => <option key={agent.name} value={agent.name}>{agent.name}</option>)}
          </select>
        </label>
        <label className="agent-mgmt-field">
          指令类型
          <select aria-label="指令类型" value={commandType} onChange={(event) => setCommandType(event.target.value)}>
            <option value="instruction">发送指令</option>
            <option value="start">开始工作</option>
            <option value="stop">结束工作</option>
          </select>
        </label>
        <label className="agent-mgmt-field agent-mgmt-message-field">
          指令内容
          <input
            ref={messageInputRef}
            aria-label="指令内容"
            value={commandMessage}
            maxLength={1000}
            placeholder="给 Agent 的指令，如：整理今日处理工单并汇报"
            onChange={(event) => setCommandMessage(event.target.value)}
          />
        </label>
        <button type="submit" className="button primary small" disabled={!commandAgent || busy.startsWith("cmd:")}>发送指令</button>
      </form>

      <div className="api-performance-table-section workbuddy-local-task" id="settings-workbuddy-local-task" role="region" aria-label="WorkBuddy 本机任务">
        <div className="api-performance-table-heading">
          <h3>WorkBuddy 本机任务</h3>
          <span className="muted tiny">先走 frp 直连本机任务 API，不通时自动降级为数据库队列由本机 worker 轮询领取</span>
        </div>
        <div className="agent-mgmt-summary" aria-label="WorkBuddy 对接状态">
          <span className="agent-mgmt-chip">应用配置 <b>{wbConfig?.clientId ? "已保存" : "未配置"}</b></span>
          <span className="agent-mgmt-chip">OAuth 授权 <b>{wbConfig?.authorized ? "已授权" : "未授权"}</b></span>
          <span className="agent-mgmt-chip">本机 WorkBuddy <b>{wbConfig?.online === true ? "在线" : wbConfig?.online === false ? "离线" : "未知"}</b></span>
          <span className="agent-mgmt-chip">frp 本机通道 <b>{wbConfig?.localApiBaseUrl ? (wbConfig.localApiOnline === true ? "在线" : wbConfig.localApiOnline === false ? "离线（走队列）" : "未知") : "未配置"}</b></span>
          {wbConfig?.openId ? <span className="agent-mgmt-chip">open_id <b>{wbConfig.openId}</b></span> : null}
        </div>
        {wbConfig?.lastError ? <p className="form-error" role="alert">{wbConfig.lastError}</p> : null}
        <form className="agent-mgmt-toolbar" aria-label="WorkBuddy 开放平台配置" onSubmit={saveWorkBuddyConfig}>
          <label className="agent-mgmt-field">
            Client ID
            <input
              aria-label="WorkBuddy Client ID"
              value={wbClientId}
              maxLength={200}
              placeholder="开放平台应用 client_id"
              onChange={(event) => setWbClientId(event.target.value)}
            />
          </label>
          <label className="agent-mgmt-field">
            Client Secret
            <input
              aria-label="WorkBuddy Client Secret"
              type="password"
              value={wbClientSecret}
              maxLength={500}
              placeholder={wbConfig?.hasClientSecret ? "已保存，留空表示不变" : "开放平台应用 client_secret"}
              onChange={(event) => setWbClientSecret(event.target.value)}
            />
          </label>
          <label className="agent-mgmt-field agent-mgmt-message-field">
            授权回调地址
            <input
              aria-label="WorkBuddy 授权回调地址"
              value={wbRedirectUri}
              maxLength={500}
              placeholder="https://117.62.207.234:8482/api/workbuddy/callback"
              onChange={(event) => setWbRedirectUri(event.target.value)}
            />
          </label>
          <label className="agent-mgmt-field">
            本机任务 API 地址（frp）
            <input
              aria-label="本机任务 API 地址"
              value={wbLocalApiBaseUrl}
              maxLength={500}
              placeholder="http://122.51.32.81:18990"
              onChange={(event) => setWbLocalApiBaseUrl(event.target.value)}
            />
          </label>
          <label className="agent-mgmt-field">
            本机任务 API 令牌
            <input
              aria-label="本机任务 API 令牌"
              type="password"
              value={wbLocalApiToken}
              maxLength={500}
              placeholder={wbConfig?.hasLocalApiToken ? "已保存，留空表示不变" : "本机任务 API 的 Bearer 令牌"}
              onChange={(event) => setWbLocalApiToken(event.target.value)}
            />
          </label>
          <button type="submit" className="button ghost small" disabled={busy === "wb:config"}>保存配置</button>
          <button
            type="button"
            className="button ghost small"
            disabled={busy === "wb:authorize" || !wbConfig?.clientId || !wbConfig?.hasClientSecret}
            onClick={startWorkBuddyAuthorize}
          >前往授权</button>
        </form>
        <p className="muted tiny workbuddy-local-task-hint">
          已配置本机任务 API（frp 入口）时优先直连本机执行；frp 不通时自动把指令写入数据库队列，由本机 worker 轮询领取并回写结果。未配置本机任务 API 时走 WorkBuddy 开放平台本地助理（需在 <a href="https://open.workbuddy.cn/" target="_blank" rel="noreferrer">open.workbuddy.cn</a> 注册应用并开通 {wbConfig?.requiredScope ?? "user.localassistant.invokable user.localassistant.readable"}，完成 OAuth 授权）。指令中提及工单编号（如 AP-279）或工单链接时，下发给本机 CLI 的内容会自动附带该工单的标题、状态、描述纯文本、最近评论与附件清单，并注入本机动作接口（环境变量 AGENT_PILOT_BASE_URL / AGENT_PILOT_TASK_TOKEN），本机 CLI 可直接查询工单、修改状态或追加评论，无需打开需要登录的网页链接。
        </p>
        <form className="agent-mgmt-toolbar" aria-label="发送本机 WorkBuddy 任务" onSubmit={sendWorkBuddyTask}>
          <label className="agent-mgmt-field agent-mgmt-message-field">
            本机任务指令
            <input
              aria-label="本机任务指令"
              value={wbTask}
              maxLength={1000}
              placeholder="输入要本机 WorkBuddy 执行的任务，如：开始处理 https://117.62.207.234:8482/issues/AP-279，开始后把状态改为进行中"
              onChange={(event) => setWbTask(event.target.value)}
            />
          </label>
          <button type="submit" className="button primary small" disabled={busy === "wb:send"}>发送到本机 WorkBuddy</button>
        </form>
      </div>

      <div className="api-performance-table-section">
        <div className="api-performance-table-heading">
          <h3>Agent 状态</h3>
          <span className="muted tiny">共 {agents.length} 个 Agent</span>
        </div>
        {loading && agents.length === 0 ? <p className="muted api-performance-loading">正在加载 Agent 状态…</p> : null}
        {!loading && agents.length === 0 ? <p className="empty-state">暂无 Agent，请先登记一个 Agent。</p> : (
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="Agent 状态列表">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>类型</th>
                  <th>状态</th>
                  <th>当前工单</th>
                  <th>当前任务</th>
                  <th>已处理时长</th>
                  <th>最后心跳</th>
                  <th>待处理指令</th>
                  <th>操作</th>
                </tr>
              </thead>
              <tbody>
                {agents.map((agent) => {
                  const startedMs = parseServerDate(agent.workStartedAtUtc)?.getTime() ?? Number.NaN;
                  const liveSeconds = agent.status === "working" && Number.isFinite(startedMs)
                    ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
                    : agent.durationSeconds;
                  const busyRow = busy.startsWith(`cmd:${agent.name}:`);
                  return (
                    <tr key={agent.id} data-testid={`agent-row-${agent.name}`} className="agent-mgmt-row">
                      <td><strong>{agent.name}</strong></td>
                      <td>{agent.agentType}</td>
                      <td><span className={`agent-status agent-status-${agent.status}`}>{AGENT_STATUS_LABEL[agent.status] ?? agent.status}</span></td>
                      <td>{agent.currentIssueKey ? <code>{agent.currentIssueKey}</code> : "—"}</td>
                      <td>{agent.currentTask || "—"}</td>
                      <td className="agent-mgmt-mono">{agent.status === "working" ? formatDuration(liveSeconds) : "—"}</td>
                      <td>{formatClock(agent.lastHeartbeatAtUtc)}</td>
                      <td>{agent.pendingCommands > 0 ? <span className="agent-pending-count">{agent.pendingCommands}</span> : "0"}</td>
                      <td>
                        <div className="agent-mgmt-actions">
                          <button type="button" className="button ghost small" disabled={busyRow} aria-label={`开始工作：${agent.name}`} onClick={() => sendCommand(agent.name, "start")}>开始工作</button>
                          <button type="button" className="button ghost small" disabled={busyRow} aria-label={`结束工作：${agent.name}`} onClick={() => sendCommand(agent.name, "stop")}>结束工作</button>
                          <button type="button" className="button ghost small" disabled={busyRow} aria-label={`发指令：${agent.name}`} onClick={() => focusInstruction(agent.name)}>发指令</button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="api-performance-table-section" id="settings-agent-command-logs">
        <div className="api-performance-table-heading">
          <h3>Agent 指令记录</h3>
          <span className="muted tiny">共 {commandPage?.total ?? 0} 条 · Agent 通过 MCP 工具 list_agent_commands / ack_agent_command 拉取并确认</span>
        </div>
        <div className="api-performance-toolbar">
          <form className="api-performance-search" onSubmit={submitCommandSearch}>
            <input
              type="search"
              value={commandSearch}
              aria-label="搜索 Agent 指令记录"
              placeholder="搜索 Agent 名称、指令内容或执行结果"
              onChange={(event) => setCommandSearch(event.target.value)}
            />
            <button type="submit" className="button ghost small" disabled={commandsLoading}>搜索</button>
          </form>
          <button type="button" className="button ghost small" disabled={commandsLoading} onClick={reloadCommands}>刷新指令记录</button>
        </div>
        {commandsError ? <p className="form-error" role="alert">{commandsError}</p> : null}
        {commandsLoading && commands.length === 0 ? <p className="muted api-performance-loading">正在加载 Agent 指令记录…</p> : null}
        {!commandsLoading && !commandsError && commands.length === 0 ? <p className="empty-state">当前条件下暂无指令记录。</p> : null}
        {commands.length > 0 ? (
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="Agent 指令列表">
              <thead>
                <tr>
                  {COMMAND_COLUMNS.map((column) => (column.key ? (
                    <th key={column.key} aria-sort={commandSortBy === column.key ? (commandSortDir === "asc" ? "ascending" : "descending") : "none"}>
                      <button
                        type="button"
                        className={`th-sort${commandSortBy === column.key ? " active" : ""}`}
                        aria-label={`按${column.label}排序`}
                        onClick={() => toggleCommandSort(column.key as string)}
                      >
                        {column.label}
                        <span aria-hidden="true">{commandSortIndicator(column.key)}</span>
                      </button>
                    </th>
                  ) : (
                    <th key={column.label}>{column.label}</th>
                  )))}
                </tr>
              </thead>
              <tbody>
                {commands.map((item) => (
                  <tr key={item.id} data-testid={`command-row-${item.id}`}>
                    <td title={item.createdAtUtc}>{formatClock(item.createdAtUtc)}</td>
                    <td>{item.agentName}</td>
                    <td>{COMMAND_TYPE_LABEL[item.commandType] ?? item.commandType}</td>
                    <td>{item.message || "—"}</td>
                    <td><span className={`agent-command-status agent-command-status-${item.status}`}>{COMMAND_STATUS_LABEL[item.status] ?? item.status}</span></td>
                    <td>{item.result || "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : null}
        {commands.length > 0 ? (
          <div className="api-performance-pagination">
            <span>第 {commandPage?.page ?? commandPageNo} / {commandPage?.totalPages ?? 1} 页</span>
            <label>每页
              <select aria-label="每页 Agent 指令记录数" value={commandPageSize} onChange={(event) => changeCommandPageSize(Number(event.target.value))}>
                <option value={10}>10</option><option value={20}>20</option><option value={50}>50</option><option value={100}>100</option>
              </select>
            </label>
            <button type="button" className="button ghost small" disabled={commandsLoading || (commandPage?.page ?? commandPageNo) <= 1} onClick={() => setCommandPage((current) => Math.max(1, current - 1))}>上一页</button>
            <button type="button" className="button ghost small" disabled={commandsLoading || (commandPage?.page ?? commandPageNo) >= (commandPage?.totalPages ?? 1)} onClick={() => setCommandPage((current) => current + 1)}>下一页</button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

function commandersPending(agents: AgentItem[]): number {
  return agents.reduce((sum, agent) => sum + (agent.pendingCommands || 0), 0);
}
