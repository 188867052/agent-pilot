import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { apiRequest } from "../api";
import { formatListTime, parseServerDate } from "../lib/format";
import { paginate } from "../lib/pagination";
import { useSettingsPageSize } from "../lib/settings-pagination";
import { useActiveTab } from "../lib/active-tab";
import { useConfirm } from "./confirm-provider";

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
  pendingCommands?: number;
};

const AGENT_PAGE_SIZE_OPTIONS = [10, 20, 50];

const AGENT_STATUS_LABEL: Record<string, string> = {
  working: "工作中",
  idle: "空闲",
  stopped: "已停止",
  offline: "离线"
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

/**
 * AP-211 / AP-295：全局设置「Agent 状态」。
 * 仅保留 Agent 实时状态列表（Agent、类型、状态、当前工单、当前任务、已处理时长、最后心跳），
 * 登记 Agent、发送指令、WorkBuddy 本机任务、Agent 指令记录等区块以及「待处理指令」「操作」列已下线（AP-295）。
 * AP-354：列表加分页（每页条数存入数据库界面配置 settings-pagination），并支持清理心跳超时的离线 Agent。
 */
export default function AgentManagementSettings() {
  const tabActive = useActiveTab();
  const confirm = useConfirm();
  const [agents, setAgents] = useState<AgentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [page, setPage] = useState(1);
  const [pageSize, savePageSize] = useSettingsPageSize("agentManagement");
  const [purging, setPurging] = useState(false);
  const [purgeNotice, setPurgeNotice] = useState("");
  const [purgeError, setPurgeError] = useState("");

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
    // AP-330：页面不可见（隐藏/失焦）时暂停 5 秒轮询，恢复可见时重新立即加载。
    if (!tabActive) {
      return () => {
        active = false;
        controller.abort();
      };
    }
    const timer = window.setInterval(() => {
      void load();
    }, 5000);
    return () => {
      active = false;
      controller.abort();
      window.clearInterval(timer);
    };
  }, [reloadTick, tabActive]);

  const count = (status: string) => agents.filter((agent) => agent.status === status).length;
  const offlineCount = count("offline");
  const paged = paginate(agents, page, pageSize);

  useEffect(() => {
    // 数据减少（如清理离线 Agent）导致当前页越界时回到最后一页。
    if (paged.page !== page) setPage(paged.page);
  }, [paged.page, page]);

  const changePageSize = (value: number) => {
    savePageSize(value);
    setPage(1);
  };

  const purgeOffline = async () => {
    if (!(await confirm({
      message: `确定清理 ${offlineCount} 个离线 Agent（心跳超时）？将删除这些 Agent 及其心跳记录，指令记录保留，操作不可恢复。`,
      danger: true,
      confirmLabel: "确认清理"
    }))) return;
    setPurging(true);
    setPurgeNotice("");
    setPurgeError("");
    try {
      const result = await apiRequest<{ removed: number; agentNames: string[] }>("/agents/purge-offline", { method: "POST" });
      setPurgeNotice(result.removed > 0
        ? `已清理 ${result.removed} 个离线 Agent：${result.agentNames.join("、")}`
        : "没有可清理的离线 Agent。");
      setReloadTick((tick) => tick + 1);
    } catch (purgeFailure) {
      setPurgeError((purgeFailure as Error).message || "清理离线 Agent 失败，请稍后重试");
    } finally {
      setPurging(false);
    }
  };

  return (
    <section className="panel nav-settings-panel agent-management" id="settings-agent-management" aria-label="Agent 状态">
      <div className="api-performance-heading">
        <div>
          <h2>Agent 状态</h2>
          <p className="muted">查看各 Agent 在线状态、当前处理工单/任务、实时处理时长与最后心跳，每 5 秒自动刷新。</p>
        </div>
        <div className="api-log-actions">
          <button type="button" className="button ghost small" disabled={loading} onClick={() => setReloadTick((tick) => tick + 1)}>刷新状态</button>
          <button
            type="button"
            className="button danger small agent-mgmt-purge"
            disabled={loading || purging || offlineCount === 0}
            title={offlineCount === 0 ? "当前没有离线 Agent" : "删除心跳超时的离线 Agent"}
            onClick={() => void purgeOffline()}
          >
            {purging ? "清理中…" : "清理离线 Agent"}
          </button>
        </div>
      </div>

      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {purgeNotice ? <p className="form-success" role="status">{purgeNotice}</p> : null}
      {purgeError ? <p className="form-error" role="alert">{purgeError}</p> : null}

      <div className="agent-mgmt-summary" aria-label="Agent 状态汇总">
        <span className="agent-mgmt-chip">Agent 总数 <b>{agents.length}</b></span>
        <span className="agent-mgmt-chip agent-mgmt-chip-working">工作中 <b>{count("working")}</b></span>
        <span className="agent-mgmt-chip agent-mgmt-chip-idle">空闲 <b>{count("idle")}</b></span>
        <span className="agent-mgmt-chip agent-mgmt-chip-offline">离线 / 已停止 <b>{offlineCount + count("stopped")}</b></span>
      </div>

      <div className="api-performance-table-section">
        <div className="api-performance-table-heading">
          <h3>Agent 状态</h3>
          <span className="muted tiny">共 {agents.length} 个 Agent</span>
        </div>
        {loading && agents.length === 0 ? <p className="muted api-performance-loading">正在加载 Agent 状态…</p> : null}
        {!loading && agents.length === 0 ? <p className="empty-state">暂无 Agent 状态数据。</p> : (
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
                </tr>
              </thead>
              <tbody>
                {paged.items.map((agent) => {
                  const startedMs = parseServerDate(agent.workStartedAtUtc)?.getTime() ?? Number.NaN;
                  const liveSeconds = agent.status === "working" && Number.isFinite(startedMs)
                    ? Math.max(0, Math.floor((nowMs - startedMs) / 1000))
                    : agent.durationSeconds;
                  return (
                    <tr key={agent.id} data-testid={`agent-row-${agent.name}`} className="agent-mgmt-row">
                      <td><strong>{agent.name}</strong></td>
                      <td>{agent.agentType}</td>
                      <td><span className={`agent-status agent-status-${agent.status}`}>{AGENT_STATUS_LABEL[agent.status] ?? agent.status}</span></td>
                      <td>{agent.currentIssueKey ? <Link className="agent-mgmt-issue-link" to={`/issues/${agent.currentIssueKey}`}>{agent.currentIssueKey}</Link> : "—"}</td>
                      <td>{agent.currentTask || "—"}</td>
                      <td className="agent-mgmt-mono">{agent.status === "working" ? formatDuration(liveSeconds) : "—"}</td>
                      {/* AP-300：最后心跳短时间显示相对时间（刚刚 / xx 分钟前 / xx 小时前 / xx 天前），悬停 title 看完整时间 */}
                      <td title={formatClock(agent.lastHeartbeatAtUtc)}>{formatListTime(agent.lastHeartbeatAtUtc)}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {agents.length > 0 ? (
          <div className="api-performance-pagination">
            <span>第 {paged.page} / {paged.totalPages} 页</span>
            <label>每页
              <select aria-label="每页 Agent 数" value={pageSize} onChange={(event) => changePageSize(Number(event.target.value))}>
                {AGENT_PAGE_SIZE_OPTIONS.map((size) => <option key={size} value={size}>{size}</option>)}
              </select>
            </label>
            <button type="button" className="button ghost small" disabled={paged.page <= 1} onClick={() => setPage(Math.max(1, paged.page - 1))}>上一页</button>
            <button type="button" className="button ghost small" disabled={paged.page >= paged.totalPages} onClick={() => setPage(paged.page + 1)}>下一页</button>
          </div>
        ) : null}
      </div>
    </section>
  );
}
