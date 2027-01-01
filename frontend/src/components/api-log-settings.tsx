import { useState } from "react";
import { apiRequest } from "../api";
import { usePagedLogQuery } from "../hooks/use-paged-log-query";
import { formatDateTime } from "../lib/format";
import { formatDuration } from "./api-performance-settings";
import { useConfirm } from "./confirm-provider";

const RANGES = [
  { value: "1h", label: "最近 1 小时" },
  { value: "24h", label: "最近 24 小时" },
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
];

/** AP-182：清理日志的可选范围（删除该时间点之前的记录，all 为全部清空）。 */
const CLEANUP_RANGES = [
  { value: "all", label: "全部日志" },
  { value: "24h", label: "24 小时前" },
  { value: "7d", label: "7 天前" },
  { value: "30d", label: "30 天前" },
];

const METHODS = ["ALL", "GET", "POST", "PUT", "PATCH", "DELETE"];

/** AP-170: 日志表格列均支持点击表头排序。 */
const COLUMNS: { key: string; label: string }[] = [
  { key: "time", label: "时间" },
  { key: "method", label: "方法" },
  { key: "path", label: "路径" },
  { key: "status", label: "状态码" },
  { key: "duration", label: "耗时" },
  { key: "query", label: "参数" },
];

function defaultSortDir(key: string): "asc" | "desc" {
  return key === "time" || key === "status" || key === "duration" ? "desc" : "asc";
}
const RESULTS = [
  { value: "all", label: "全部结果" },
  { value: "success", label: "成功 (<400)" },
  { value: "failed", label: "失败 (≥400)" },
];

type ApiLogItem = {
  id: number;
  requestedAtUtc: string;
  method: string;
  path: string;
  queryString: string | null;
  routeTemplate: string | null;
  statusCode: number;
  durationMs: number;
  succeeded: boolean;
  /** AP-192：仅 /api/mcp 记录有值。 */
  mcpMethod: string | null;
  mcpTool: string | null;
};

type ApiLogStats = {
  totalCalls: number;
  failedCalls: number;
  averageDurationMs: number;
  callsToday: number;
};

type ApiLogPage = {
  items: ApiLogItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
  stats: ApiLogStats;
};

/** AP-151：全局设置页下方的 API 日志列表，参考 QuantHub 管理台 /admin/logs。 */
export default function ApiLogSettings() {
  const [range, setRange] = useState("24h");
  const [method, setMethod] = useState("ALL");
  const [result, setResult] = useState("all");
  const [cleanupRange, setCleanupRange] = useState("all");
  const [cleaning, setCleaning] = useState(false);
  const [cleanupMsg, setCleanupMsg] = useState("");
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const confirm = useConfirm();

  // AP-277：搜索、排序、分页与刷新逻辑统一走 usePagedLogQuery；range/method/result 作为固定筛选参数。
  const {
    data,
    loading,
    error,
    search,
    setSearch,
    page,
    setPage,
    pageSize,
    changePageSize,
    sortBy,
    sortDir,
    toggleSort,
    sortIndicator,
    submitSearch,
    reload,
  } = usePagedLogQuery<ApiLogPage>("/logs", {
    defaultSortDir,
    initialSortBy: "time",
    initialPageSize: 20,
    filters: { range, method: method === "ALL" ? "" : method, result },
  });

  // AP-182：按所选范围清理日志，删除前二次确认，完成后提示删除条数并刷新列表。
  const cleanupLogs = async () => {
    const label = CLEANUP_RANGES.find((item) => item.value === cleanupRange)?.label ?? cleanupRange;
    const ok = await confirm({
      message: `确定删除「${label}」的 API 日志？删除后不可恢复。`,
      danger: true,
      confirmLabel: "确认清理",
    });
    if (!ok) return;
    setCleaning(true);
    setCleanupMsg("");
    try {
      const deleted = await apiRequest<{ deleted: number }>(`/logs?range=${encodeURIComponent(cleanupRange)}`, {
        method: "DELETE",
      });
      setCleanupMsg(`已清理 ${deleted.deleted} 条日志`);
      setPage(1);
      reload();
    } catch (cleanupError) {
      setCleanupMsg((cleanupError as Error).message || "清理失败，请稍后重试");
    } finally {
      setCleaning(false);
    }
  };

  const stats = data?.stats;
  const items = data?.items ?? [];
  const metrics = [
    { label: "请求总数", value: String(stats?.totalCalls ?? 0) },
    { label: "失败请求", value: String(stats?.failedCalls ?? 0) },
    { label: "平均耗时", value: formatDuration(stats?.averageDurationMs) },
    { label: "今日请求", value: String(stats?.callsToday ?? 0) },
  ];

  return (
    <section
      className="panel nav-settings-panel api-performance api-logs"
      id="settings-api-logs"
      aria-label="API 日志列表"
    >
      <div className="api-performance-heading">
        <div>
          <h2>API 日志</h2>
          <p className="muted">所有 /api 请求自动记录，可按方法、结果、路径与时间检索查看调用详情。</p>
        </div>
        <div className="api-log-actions">
          <label>
            <span className="sr-only">清理范围</span>
            <select
              aria-label="清理范围"
              value={cleanupRange}
              onChange={(event) => setCleanupRange(event.target.value)}
            >
              {CLEANUP_RANGES.map((item) => (
                <option key={item.value} value={item.value}>
                  清理{item.label}
                </option>
              ))}
            </select>
          </label>
          <button type="button" className="button ghost small" disabled={loading || cleaning} onClick={cleanupLogs}>
            {cleaning ? "正在清理…" : "清理日志"}
          </button>
          <button type="button" className="button ghost small" disabled={loading} onClick={reload}>
            刷新日志
          </button>
        </div>
      </div>

      {cleanupMsg ? (
        <p className="notice api-log-cleanup-msg" role="status">
          {cleanupMsg}
        </p>
      ) : null}

      <div className="api-performance-summary" role="group" aria-label="API 日志摘要">
        {metrics.map((metric) => (
          <div className="api-performance-metric" key={metric.label}>
            <span>{metric.label}</span>
            <strong>{metric.value}</strong>
          </div>
        ))}
      </div>

      <div className="api-performance-toolbar">
        <form className="api-performance-search" onSubmit={submitSearch}>
          <input
            type="search"
            value={search}
            aria-label="搜索 API 日志"
            placeholder="搜索路径或参数"
            onChange={(event) => setSearch(event.target.value)}
          />
          <button type="submit" className="button ghost small" disabled={loading}>
            搜索
          </button>
        </form>
        <label>
          <span className="sr-only">日志时间范围</span>
          <select
            aria-label="日志时间范围"
            value={range}
            onChange={(event) => {
              setRange(event.target.value);
              setPage(1);
            }}
          >
            {RANGES.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">请求方法</span>
          <select
            aria-label="请求方法"
            value={method}
            onChange={(event) => {
              setMethod(event.target.value);
              setPage(1);
            }}
          >
            {METHODS.map((item) => (
              <option key={item} value={item}>
                {item === "ALL" ? "全部方法" : item}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="sr-only">请求结果</span>
          <select
            aria-label="请求结果"
            value={result}
            onChange={(event) => {
              setResult(event.target.value);
              setPage(1);
            }}
          >
            {RESULTS.map((item) => (
              <option key={item.value} value={item.value}>
                {item.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <p className="muted api-performance-loading">正在加载 API 日志…</p> : null}
      {!loading && !error && items.length === 0 ? (
        <p className="empty-state api-performance-empty">当前条件下暂无 API 日志。</p>
      ) : null}

      {items.length > 0 ? (
        <div className="api-performance-table-section">
          <div className="api-performance-table-heading">
            <h3>请求记录</h3>
            <span className="muted">共 {data?.total ?? 0} 条记录</span>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="API 日志列表">
              <thead>
                <tr>
                  {COLUMNS.map((column) => (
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
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr
                    key={item.id}
                    className="api-log-row"
                    onClick={() => setExpandedId(expandedId === item.id ? null : item.id)}
                  >
                    <td title={item.requestedAtUtc}>{formatDateTime(item.requestedAtUtc)}</td>
                    <td>
                      <span className={`api-log-method method-${item.method.toLowerCase()}`}>{item.method}</span>
                    </td>
                    <td>
                      <code title={item.path}>{item.routeTemplate ?? item.path}</code>
                    </td>
                    <td>
                      <span className={`api-log-status ${item.succeeded ? "ok" : "failed"}`}>{item.statusCode}</span>
                    </td>
                    <td>{formatDuration(item.durationMs)}</td>
                    <td>
                      <code className="api-performance-query" title={item.queryString ?? ""}>
                        {item.queryString || "—"}
                      </code>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {expandedId !== null && items.find((item) => item.id === expandedId) ? (
            <div className="api-log-detail" role="region" aria-label="日志详情">
              {(() => {
                const detail = items.find((item) => item.id === expandedId)!;
                return (
                  <>
                    <strong>
                      日志 #{detail.id} · {detail.method} {detail.path}
                    </strong>
                    <span>路由模板：{detail.routeTemplate || "—"}</span>
                    <span>查询参数：{detail.queryString || "—"}</span>
                    {/* AP-192：MCP 请求额外展示 JSON-RPC 方法与被调用的工具。 */}
                    {detail.mcpMethod ? <span>MCP 方法：{detail.mcpMethod}</span> : null}
                    {detail.mcpTool ? <span>MCP 工具：{detail.mcpTool}</span> : null}
                    <span>时间：{detail.requestedAtUtc}</span>
                  </>
                );
              })()}
            </div>
          ) : null}
          <div className="api-performance-pagination">
            <span>
              第 {data?.page ?? page} / {data?.totalPages ?? 1} 页
            </span>
            <label>
              每页
              <select
                aria-label="每页日志数"
                value={pageSize}
                onChange={(event) => changePageSize(Number(event.target.value))}
              >
                <option value={20}>20</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </label>
            <button
              type="button"
              className="button ghost small"
              disabled={loading || (data?.page ?? page) <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              上一页
            </button>
            <button
              type="button"
              className="button ghost small"
              disabled={loading || (data?.page ?? page) >= (data?.totalPages ?? 1)}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
