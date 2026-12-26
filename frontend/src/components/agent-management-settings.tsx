import { FormEvent, useEffect, useRef, useState } from "react";
import { apiRequest } from "../api";
import { parseServerDate } from "../lib/format";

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

/** AP-211：全局设置「Agent 管理」：查看 Agent 状态、当前任务与实时处理时长，登记 Agent、开始/结束工作并发送指令。 */
export default function AgentManagementSettings() {
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [commands, setCommands] = useState<AgentCommandItem[]>([]);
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
  const messageInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    let active = true;
    const load = async () => {
      try {
        const [agentList, commandList] = await Promise.all([
          apiRequest<AgentItem[]>("/agents", { signal: controller.signal }),
          apiRequest<AgentCommandItem[]>("/agents/commands?limit=20", { signal: controller.signal })
        ]);
        if (!active) return;
        setAgents(agentList ?? []);
        setCommands(commandList ?? []);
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
      setNotice(successText);
      setReloadTick((tick) => tick + 1);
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

      <div className="api-performance-table-section">
        <div className="api-performance-table-heading">
          <h3>Agent 指令记录</h3>
          <span className="muted tiny">最近 {commands.length} 条 · Agent 通过 MCP 工具 list_agent_commands / ack_agent_command 拉取并确认</span>
        </div>
        {commands.length === 0 ? <p className="empty-state">暂无指令记录。</p> : (
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="Agent 指令列表">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>Agent</th>
                  <th>指令类型</th>
                  <th>内容</th>
                  <th>状态</th>
                  <th>结果</th>
                </tr>
              </thead>
              <tbody>
                {commands.map((item) => (
                  <tr key={item.id} data-testid={`command-row-${item.id}`}>
                    <td>{formatClock(item.createdAtUtc)}</td>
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
        )}
      </div>
    </section>
  );
}

function commandersPending(agents: AgentItem[]): number {
  return agents.reduce((sum, agent) => sum + (agent.pendingCommands || 0), 0);
}
