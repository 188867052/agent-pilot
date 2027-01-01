import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { apiRequest } from "../api";
import { formatDateTime } from "../lib/format";
import { useSettingsPageSize } from "../lib/settings-pagination";

type SystemAlert = {
  id: number;
  type: string;
  severity: string;
  title: string;
  message: string;
  status: "open" | "acknowledged" | "resolved" | string;
  createdAtUtc: string;
  acknowledgedAtUtc: string | null;
  acknowledgedBy: string | null;
  occurrenceCount?: number;
  lastOccurredAtUtc?: string | null;
  resolvedAtUtc?: string | null;
};

type SystemAlertPage = {
  items: SystemAlert[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  openCount: number;
};

const TYPE_LABELS: Record<string, string> = {
  slow_calls: "慢调用",
  high_failure_rate: "失败率",
  log_dropped: "日志丢弃",
  service_restart: "服务重启",
  database_growth: "数据库增长",
};

const ALERT_PAGE_SIZE_OPTIONS = [10, 20, 50];

/** AP-296 / AP-347 / AP-354：系统告警面板——展示慢调用/失败率/日志丢弃/服务重启/数据库增长告警，支持单条与全部确认；
 * 同类未确认告警合并为一条并累计发生次数，状态型告警条件消失后自动标为「已恢复」；
 * 列表走服务端分页，每页条数存入数据库界面配置 settings-pagination。 */
export default function SystemAlertSettings() {
  const queryClient = useQueryClient();
  const [onlyOpen, setOnlyOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [page, setPage] = useState(1);
  const [pageSize, savePageSize] = useSettingsPageSize("systemAlerts");

  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["system-alerts", onlyOpen, page, pageSize],
    queryFn: () =>
      apiRequest<SystemAlertPage>(`/alerts?status=${onlyOpen ? "open" : ""}&page=${page}&pageSize=${pageSize}`),
    refetchInterval: 30000,
  });

  // 告警总数减少导致当前页越界时回到最后一页（新页数据加载中 data 为空，不裁剪）。
  useEffect(() => {
    if (!data) return;
    const lastPage = Math.max(1, data.totalPages);
    if (page > lastPage) setPage(lastPage);
  }, [data, page]);

  const alerts = data?.items ?? [];
  const openCount = data?.openCount ?? 0;
  const totalPages = Math.max(1, data?.totalPages ?? 1);
  const criticalCount = alerts.filter((alert) => alert.severity === "critical" && alert.status === "open").length;
  const acknowledgedCount = alerts.filter((alert) => alert.status === "acknowledged").length;
  const resolvedCount = alerts.filter((alert) => alert.status === "resolved").length;
  const severityLabel = (severity: string) =>
    severity === "critical" ? "严重" : severity === "info" ? "提示" : "警告";
  const statusLabel = (alert: SystemAlert) =>
    alert.status === "open"
      ? "未确认"
      : alert.status === "resolved"
        ? "已恢复"
        : `已确认${alert.acknowledgedBy ? `（${alert.acknowledgedBy}）` : ""}`;

  const changeOnlyOpen = (checked: boolean) => {
    setOnlyOpen(checked);
    setPage(1);
  };

  const changePageSize = (value: number) => {
    savePageSize(value);
    setPage(1);
  };

  async function acknowledge(id: number) {
    setNotice("");
    setActionError("");
    try {
      await apiRequest(`/alerts/${id}/ack`, { method: "POST" });
      setNotice("已确认该告警。");
      await queryClient.invalidateQueries({ queryKey: ["system-alerts"] });
      await refetch();
    } catch (err) {
      setActionError((err as Error).message);
    }
  }

  async function acknowledgeAll() {
    setNotice("");
    setActionError("");
    try {
      const res = await apiRequest<{ acknowledged: number }>("/alerts/ack-all", { method: "POST" });
      setNotice(`已确认 ${res.acknowledged} 条未确认告警。`);
      await queryClient.invalidateQueries({ queryKey: ["system-alerts"] });
      await refetch();
    } catch (err) {
      setActionError((err as Error).message);
    }
  }

  return (
    <section className="panel nav-settings-panel" id="settings-system-alerts" aria-label="系统告警">
      <div className="panel-header">
        <div>
          <h2>系统告警</h2>
          <p className="muted">
            后台每分钟评估一次规则：慢调用数量、接口失败率、API
            日志队列丢弃、服务重启、数据库事务日志占比。同类告警未确认期间只保留一条并累计发生次数（更新最新详情与最近发生时间），不再重复刷屏；慢调用、失败率、数据库增长等状态型告警在条件消失后自动标记为「已恢复」；发布窗口内的正常重启由
            Release 日志追溯，不再产生告警。
          </p>
        </div>
        <div className="heading-actions">
          <button type="button" className="button ghost small" onClick={() => void refetch()}>
            刷新
          </button>
          <button
            type="button"
            className="button primary small"
            disabled={openCount === 0}
            onClick={() => void acknowledgeAll()}
          >
            全部确认
          </button>
        </div>
      </div>

      <div className="system-alert-summary" role="group" aria-label="告警概览">
        <div className={`system-alert-stat${openCount > 0 ? " attention" : ""}`}>
          <span>待确认</span>
          <strong data-testid="alert-open-count">{openCount}</strong>
          <small>需要人工关注的告警</small>
        </div>
        <div className={`system-alert-stat${criticalCount > 0 ? " critical" : ""}`}>
          <span>严重告警</span>
          <strong data-testid="alert-critical-count">{criticalCount}</strong>
          <small>当前页中未确认的严重级别</small>
        </div>
        <div className="system-alert-stat">
          <span>本页已确认 / 已恢复</span>
          <strong>
            {acknowledgedCount} / {resolvedCount}
          </strong>
          <small>确认后保留记录供追溯</small>
        </div>
      </div>

      <div className="api-performance-toolbar system-alert-toolbar">
        <label className="system-alert-filter">
          <input type="checkbox" checked={onlyOpen} onChange={(event) => changeOnlyOpen(event.target.checked)} />
          <span>仅看未确认（{openCount}）</span>
        </label>
        <span className="muted">
          共 {data?.total ?? 0} 条告警 · 当前页显示 {alerts.length} 条
        </span>
      </div>

      {notice ? (
        <p className="form-success" role="status">
          {notice}
        </p>
      ) : null}
      {actionError ? (
        <p className="form-error" role="alert">
          {actionError}
        </p>
      ) : null}
      {error ? (
        <p className="form-error" role="alert">
          {(error as Error).message}
        </p>
      ) : null}
      {isLoading ? <p className="muted">正在加载系统告警…</p> : null}
      {!isLoading && !error && alerts.length === 0 ? <p className="empty-state">暂无系统告警。</p> : null}

      {alerts.length > 0 ? (
        <div className="table-wrap">
          <table className="all-issues-table system-alerts-table" aria-label="系统告警列表">
            <thead>
              <tr>
                <th>时间</th>
                <th>类型</th>
                <th>级别</th>
                <th>标题</th>
                <th>详情</th>
                <th>状态</th>
                <th>操作</th>
              </tr>
            </thead>
            <tbody>
              {alerts.map((alert) => (
                <tr
                  key={alert.id}
                  className={`${alert.status === "open" ? "is-open" : alert.status === "resolved" ? "is-resolved" : "is-acknowledged"}${alert.severity === "critical" ? " is-critical" : ""}`}
                >
                  <td className="alert-time">
                    {formatDateTime(alert.lastOccurredAtUtc ?? alert.createdAtUtc)}
                    {(alert.occurrenceCount ?? 1) > 1 ? (
                      <span className="alert-occurrences">共 {alert.occurrenceCount} 次</span>
                    ) : null}
                  </td>
                  <td>
                    <span className="alert-type-chip">{TYPE_LABELS[alert.type] ?? alert.type}</span>
                  </td>
                  <td>
                    <span className={`alert-severity severity-${alert.severity}`}>{severityLabel(alert.severity)}</span>
                  </td>
                  <td>
                    <strong className="alert-title">{alert.title}</strong>
                  </td>
                  <td>
                    <div className="alert-message" title={alert.message}>
                      {alert.message}
                    </div>
                  </td>
                  <td>
                    <span
                      className={`alert-status-chip ${alert.status === "open" ? "open" : alert.status === "resolved" ? "resolved" : "acknowledged"}`}
                    >
                      {statusLabel(alert)}
                    </span>
                  </td>
                  <td>
                    {alert.status === "open" ? (
                      <button type="button" className="button ghost small" onClick={() => void acknowledge(alert.id)}>
                        确认
                      </button>
                    ) : (
                      "—"
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {(data?.total ?? 0) > 0 ? (
        <div className="api-performance-pagination">
          <span>
            第 {data?.page ?? page} / {totalPages} 页
          </span>
          <label>
            每页
            <select
              aria-label="每页告警数"
              value={pageSize}
              onChange={(event) => changePageSize(Number(event.target.value))}
            >
              {ALERT_PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button ghost small"
            disabled={isLoading || (data?.page ?? page) <= 1}
            onClick={() => setPage(Math.max(1, (data?.page ?? page) - 1))}
          >
            上一页
          </button>
          <button
            type="button"
            className="button ghost small"
            disabled={isLoading || (data?.page ?? page) >= totalPages}
            onClick={() => setPage((data?.page ?? page) + 1)}
          >
            下一页
          </button>
        </div>
      ) : null}
    </section>
  );
}
