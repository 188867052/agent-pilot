import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import { formatDateTime } from "../lib/format";
import { useConfirm } from "./confirm-provider";

type RunLog = {
  id: number;
  trigger: string;
  ranAtUtc: string;
  affectedCount: number;
  message: string;
};

type TaskState = {
  enabled: boolean;
  thresholdHours: number;
  staleCount: number;
  lastRunAtUtc: string | null;
  lastAffectedCount: number | null;
  logs: RunLog[];
};

type RunLogPage = {
  items: RunLog[];
  total: number;
  page: number;
  pageSize: number;
};

type CleanupResult = {
  deletedCount: number;
  message: string;
};

type RunResult = {
  executed: boolean;
  affectedCount: number;
  message: string;
  affectedIssues: string[];
  state: TaskState;
};

const ENDPOINT = "/automation/stale-issue-task";
/** WS-30：运行日志每页条数（后端分页）。 */
const LOG_PAGE_SIZE = 10;

function triggerLabel(trigger: string): string {
  return trigger === "auto" ? "自动" : "手动";
}

/** AP-164：服务管理只保留一个定时任务——超时未更新的 In Progress issue 自动刷回 To Do。 */
export default function ServiceManagementSettings() {
  const [task, setTask] = useState<TaskState | null>(null);
  const [hoursDraft, setHoursDraft] = useState("3");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // WS-30：运行日志独立分页加载，支持清理全部日志。
  const [logs, setLogs] = useState<RunLog[]>([]);
  const [logTotal, setLogTotal] = useState(0);
  const [logPage, setLogPage] = useState(1);
  const [logLoading, setLogLoading] = useState(true);
  const [logError, setLogError] = useState("");
  const [cleaning, setCleaning] = useState(false);
  const confirm = useConfirm();

  const applyState = (next: TaskState) => {
    setTask(next);
    setHoursDraft(String(next.thresholdHours));
  };

  const loadLogs = (page: number) => {
    setLogLoading(true);
    setLogError("");
    apiRequest<RunLogPage>(`${ENDPOINT}/logs?page=${page}&pageSize=${LOG_PAGE_SIZE}`)
      .then((data) => {
        setLogs(data.items);
        setLogTotal(data.total);
        setLogPage(data.page);
      })
      .catch((requestError: Error) => setLogError(requestError.message))
      .finally(() => setLogLoading(false));
  };

  const load = () => {
    setLoading(true);
    setError("");
    apiRequest<TaskState>(ENDPOINT)
      .then(applyState)
      .catch((requestError: Error) => setError(requestError.message))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    load();
    loadLogs(1);
  }, []);

  const persist = async (enabled: boolean, hours: number, successText: string) => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const next = await apiRequest<TaskState>(ENDPOINT, {
        method: "PUT",
        body: JSON.stringify({ enabled, thresholdHours: hours }),
      });
      applyState(next);
      setNotice(successText);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "保存失败");
    } finally {
      setBusy(false);
    }
  };

  const toggleEnabled = (enabled: boolean) => {
    const hours = Number(hoursDraft) || task?.thresholdHours || 3;
    void persist(enabled, hours, `定时任务已${enabled ? "启用" : "停用"}`);
  };

  const saveHours = () => {
    const hours = Number(hoursDraft);
    if (!Number.isInteger(hours) || hours < 1 || hours > 720) {
      setError("超时小时数需为 1 ~ 720 之间的整数");
      return;
    }
    void persist(task?.enabled ?? true, hours, `已保存：超过 ${hours} 小时未更新自动刷回「待办」`);
  };

  const runNow = async () => {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await apiRequest<RunResult>(`${ENDPOINT}/run`, { method: "POST" });
      applyState(result.state);
      setNotice(`已手动触发：${result.message}`);
      loadLogs(1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "手动触发失败");
    } finally {
      setBusy(false);
    }
  };

  const clearLogs = async () => {
    const ok = await confirm({
      message: `确定清理全部 ${logTotal} 条运行日志？清理后不可恢复。`,
      danger: true,
      confirmLabel: "确认清理",
    });
    if (!ok) return;
    setCleaning(true);
    setError("");
    setNotice("");
    try {
      const result = await apiRequest<CleanupResult>(`${ENDPOINT}/logs`, { method: "DELETE" });
      setNotice(result.message || `已清理 ${result.deletedCount} 条运行日志`);
      loadLogs(1);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "清理运行日志失败");
    } finally {
      setCleaning(false);
    }
  };

  const logTotalPages = Math.max(1, Math.ceil(logTotal / LOG_PAGE_SIZE));

  return (
    <section className="panel nav-settings-panel" id="settings-services" aria-label="服务管理">
      <div className="nav-settings-toolbar">
        <div>
          <h2>服务管理</h2>
          <p className="muted">
            唯一的定时任务：超过设定小时数没有更新、且状态为「进行中」的工单，将自动刷回「待办」。
          </p>
        </div>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p className="form-success" role="status">
          {notice}
        </p>
      ) : null}

      {loading && !task ? <p className="muted">正在加载定时任务配置…</p> : null}

      {task ? (
        <>
          <div className="stale-task-card" role="group" aria-label="超时未更新工单自动回退">
            <div className="stale-task-head">
              <div>
                <strong>超时未更新工单自动回退</strong>
                <p className="muted">
                  状态为「进行中」且超过 {task.thresholdHours} 小时没有更新的工单，会自动刷回「待办」。
                </p>
              </div>
              <span className={`service-badge ${task.enabled ? "" : "service-badge-off"}`}>
                {task.enabled ? "已启用" : "已停用"}
              </span>
            </div>

            <div className="stale-task-controls">
              <label className="checkbox">
                <input
                  type="checkbox"
                  aria-label="定时任务开关"
                  checked={task.enabled}
                  disabled={busy}
                  onChange={(event) => toggleEnabled(event.target.checked)}
                />
                <span>{task.enabled ? "运行中" : "已停止"}</span>
              </label>

              <label className="stale-task-hours">
                <span>超过多少小时未更新</span>
                <input
                  type="number"
                  min={1}
                  max={720}
                  step={1}
                  aria-label="超时未更新小时数"
                  value={hoursDraft}
                  disabled={busy}
                  onChange={(event) => setHoursDraft(event.target.value)}
                />
                <span>小时</span>
              </label>

              <div className="heading-actions">
                <button
                  type="button"
                  className="button primary small"
                  aria-label="保存定时任务设置"
                  disabled={busy}
                  onClick={saveHours}
                >
                  保存设置
                </button>
                <button
                  type="button"
                  className="button ghost small"
                  aria-label="手动触发定时任务"
                  disabled={busy}
                  onClick={runNow}
                >
                  手动触发
                </button>
              </div>
            </div>

            <div className="stale-task-summary" role="group" aria-label="定时任务状态">
              <span>
                当前符合条件：<strong>{task.staleCount}</strong> 个工单
              </span>
              <span>
                上次运行：{task.lastRunAtUtc ? formatDateTime(task.lastRunAtUtc) : "尚未运行"}
                {task.lastRunAtUtc ? `（处理 ${task.lastAffectedCount ?? 0} 个工单）` : ""}
              </span>
            </div>
          </div>

          <div className="service-logs" role="region" aria-label="定时任务运行日志">
            <div className="nav-settings-toolbar">
              <h3>运行日志</h3>
              <div className="service-log-actions">
                <button
                  type="button"
                  className="button ghost small"
                  aria-label="清理运行日志"
                  disabled={cleaning || logLoading || logTotal === 0}
                  onClick={() => void clearLogs()}
                >
                  {cleaning ? "正在清理…" : "清理日志"}
                </button>
              </div>
            </div>
            {logError ? (
              <p className="form-error" role="alert">
                {logError}
              </p>
            ) : null}
            {logLoading && logs.length === 0 ? <p className="muted">正在加载运行日志…</p> : null}
            {!logLoading && !logError && logTotal === 0 ? <p className="muted">暂无运行记录</p> : null}
            {logs.length > 0 ? (
              <ul className="service-log-list">
                {logs.map((entry) => (
                  <li className="service-log-line" key={entry.id}>
                    <span className="service-log-time">{formatDateTime(entry.ranAtUtc)}</span>{" "}
                    <span className="service-log-level">{triggerLabel(entry.trigger)}</span>{" "}
                    <span>{entry.message}</span>
                  </li>
                ))}
              </ul>
            ) : null}
            {logTotal > 0 ? (
              <div className="service-log-pagination" role="group" aria-label="运行日志分页">
                <span>
                  第 {logPage} / {logTotalPages} 页 · 共 {logTotal} 条
                </span>
                <button
                  type="button"
                  className="button ghost small"
                  aria-label="运行日志上一页"
                  disabled={logLoading || logPage <= 1}
                  onClick={() => loadLogs(logPage - 1)}
                >
                  上一页
                </button>
                <button
                  type="button"
                  className="button ghost small"
                  aria-label="运行日志下一页"
                  disabled={logLoading || logPage >= logTotalPages}
                  onClick={() => loadLogs(logPage + 1)}
                >
                  下一页
                </button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}
    </section>
  );
}
