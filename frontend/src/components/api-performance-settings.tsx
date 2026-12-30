import { useState } from "react";
import { usePagedLogQuery } from "../hooks/use-paged-log-query";
import { formatDateTime } from "../lib/format";

const RANGES = [
  { value: "1h", label: "最近 1 小时" },
  { value: "24h", label: "最近 24 小时" },
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" }
];

const SORTS = [
  { value: "p95", label: "按 P95 耗时" },
  { value: "avg", label: "按平均耗时" },
  { value: "max", label: "按最大耗时" },
  { value: "p50", label: "按 P50 耗时" },
  { value: "p99", label: "按 P99 耗时" },
  { value: "calls", label: "按调用次数" },
  { value: "failed", label: "按失败次数" },
  { value: "path", label: "按 API 接口" },
  { value: "method", label: "按方法" },
  { value: "lastseen", label: "按最近调用" }
];

/** AP-169: 表格列均支持点击表头排序。 */
const COLUMNS: { key: string; label: string }[] = [
  { key: "path", label: "API 接口" },
  { key: "method", label: "方法" },
  { key: "calls", label: "调用次数" },
  { key: "failed", label: "失败" },
  { key: "avg", label: "平均" },
  { key: "p50", label: "P50" },
  { key: "p95", label: "P95" },
  { key: "p99", label: "P99" },
  { key: "max", label: "最大" },
  { key: "lastseen", label: "最近调用" }
];

function defaultSortDir(key: string): "asc" | "desc" {
  return key === "path" || key === "method" ? "asc" : "desc";
}

type PerformanceSummary = {
  totalCalls: number;
  failedCalls: number;
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  slowCalls: number;
  droppedSamples?: number;
};

type PerformanceEndpoint = {
  method: string;
  path: string;
  calls: number;
  failedCalls: number;
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  lastSeenAtUtc: string;
};

type SlowRequest = {
  requestedAtUtc: string;
  method: string;
  path: string;
  queryString: string | null;
  durationMs: number;
  statusCode: number;
};

type PerformanceResponse = {
  summary: PerformanceSummary;
  endpoints: PerformanceEndpoint[];
  slowRequests: SlowRequest[];
  truncated: boolean;
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

export function formatDuration(value?: number): string {
  const ms = value ?? 0;
  if (ms >= 1000) return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)} s`;
  return `${Math.round(ms * 10) / 10} ms`;
}

function Duration({ value }: { value: number }) {
  const className = value >= 1000 ? "api-duration slow" : value >= 500 ? "api-duration warn" : "api-duration";
  return <span className={className}>{formatDuration(value)}</span>;
}

/** AP-149：全局设置中的 API 响应速度统计。 */
export default function ApiPerformanceSettings() {
  const [range, setRange] = useState("24h");
  const [cleanupRange, setCleanupRange] = useState("30d");
  const [cleaning, setCleaning] = useState(false);
  const [cleanupMessage, setCleanupMessage] = useState("");

  async function cleanupLogs() {
    const label = RANGES.find((item) => item.value === cleanupRange)?.label ?? cleanupRange;
    if (!window.confirm(`确定删除 ${label} 之前的 API 日志吗？此操作不可撤销。`)) return;
    setCleaning(true);
    setCleanupMessage("");
    try {
      const response = await fetch(`/api/logs?range=${encodeURIComponent(cleanupRange)}`, {
        method: "DELETE",
        credentials: "include"
      });
      if (!response.ok) throw new Error(`清理失败（${response.status}）`);
      const result = await response.json() as { deleted: number };
      setCleanupMessage(`已清理 ${result.deleted.toLocaleString()} 条历史 API 日志。`);
      await reload();
    } catch (error) {
      setCleanupMessage(error instanceof Error ? error.message : "清理失败，请重试。");
    } finally {
      setCleaning(false);
    }
  }
  // AP-277：搜索、排序、分页与刷新逻辑统一走 usePagedLogQuery；range 作为固定筛选参数。
  const {
    data, loading, error, search, setSearch, page, setPage, pageSize, changePageSize,
    sortBy, sortDir, toggleSort, changeSortBy, sortIndicator, submitSearch, reload
  } = usePagedLogQuery<PerformanceResponse>("/performance", {
    defaultSortDir,
    initialSortBy: "p95",
    initialPageSize: 10,
    filters: { range }
  });

  const summary = data?.summary;
  const endpoints = data?.endpoints ?? [];
  const slowRequests = data?.slowRequests ?? [];
  const metrics = [
    { label: "请求总数", value: String(summary?.totalCalls ?? 0) },
    { label: "平均耗时", value: formatDuration(summary?.averageMs) },
    { label: "P95 耗时", value: formatDuration(summary?.p95Ms) },
    { label: "P99 耗时", value: formatDuration(summary?.p99Ms) },
    { label: "慢请求（≥1 秒）", value: String(summary?.slowCalls ?? 0) },
    // AP-296：日志队列满被丢弃的样本数（0 时不额外占位）。
    ...(summary?.droppedSamples ? [{ label: "日志丢弃样本", value: String(summary.droppedSamples) }] : [])
  ];

  return (
    <section className="panel nav-settings-panel api-performance" id="settings-api-performance" aria-label="API 响应速度统计">
      <div className="api-performance-heading">
        <div>
          <h2>API 响应速度统计</h2>
          <p className="muted">按接口统计调用次数和耗时分布（P50 / P95 / P99 / 最大值），仅统计 API 请求。</p>
        </div>
        <button type="button" className="button ghost small" disabled={loading} onClick={reload}>刷新统计</button>
      </div>

      <div className="api-performance-summary" aria-label="API 性能摘要">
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
            aria-label="搜索 API 接口"
            placeholder="搜索接口路径"
            onChange={(event) => setSearch(event.target.value)}
          />
          <button type="submit" className="button ghost small" disabled={loading}>搜索</button>
        </form>
        <label>
          <span className="sr-only">统计时间范围</span>
          <select aria-label="统计时间范围" value={range} onChange={(event) => { setRange(event.target.value); setPage(1); }}>
            {RANGES.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
        <label>
          <span className="sr-only">接口排序方式</span>
          <select aria-label="接口排序方式" value={sortBy} onChange={(event) => changeSortBy(event.target.value)}>
            {SORTS.map((item) => <option key={item.value} value={item.value}>{item.label}</option>)}
          </select>
        </label>
      </div>

      <div className="api-performance-cleanup" aria-label="API 日志数据清理">
        <label>
          <span>清理历史数据</span>
          <select aria-label="清理时间范围" value={cleanupRange} onChange={(event) => setCleanupRange(event.target.value)} disabled={cleaning}>
            {RANGES.map((item) => <option key={item.value} value={item.value}>{item.label}之前</option>)}
          </select>
        </label>
        <button type="button" className="button ghost small danger" disabled={cleaning || loading} onClick={cleanupLogs}>
          {cleaning ? "正在清理…" : "清理历史日志"}
        </button>
        <span className="muted">仅删除选定时间之前的记录，不影响当前统计窗口。</span>
      </div>
      {cleanupMessage ? <p className="muted" role="status">{cleanupMessage}</p> : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {loading ? <p className="muted api-performance-loading">正在加载 API 响应速度统计…</p> : null}
      {!loading && data?.truncated ? <p className="muted">样本已达 20 万条上限，当前结果基于最近 20 万条请求。</p> : null}
      {!loading && !error && endpoints.length === 0 ? <p className="empty-state api-performance-empty">当前时间范围内暂无 API 请求记录。</p> : null}

      {endpoints.length > 0 ? (
        <div className="api-performance-table-section">
          <div className="api-performance-table-heading">
            <h3>按接口统计</h3>
            <span className="muted">共 {data?.total ?? 0} 个接口 · 失败 {summary?.failedCalls ?? 0} 次</span>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="按接口响应速度统计">
              <thead>
                <tr>
                  {COLUMNS.map((column) => (
                    <th key={column.key} aria-sort={sortBy === column.key ? (sortDir === "asc" ? "ascending" : "descending") : "none"}>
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
                {endpoints.map((item) => (
                  <tr key={`${item.method} ${item.path}`}>
                    <td><code title={item.path}>{item.path}</code></td>
                    <td>{item.method}</td>
                    <td>{item.calls}</td>
                    <td>{item.failedCalls}</td>
                    <td><Duration value={item.averageMs} /></td>
                    <td><Duration value={item.p50Ms} /></td>
                    <td><Duration value={item.p95Ms} /></td>
                    <td><Duration value={item.p99Ms} /></td>
                    <td><Duration value={item.maxMs} /></td>
                    <td title={item.lastSeenAtUtc}>{formatDateTime(item.lastSeenAtUtc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="api-performance-pagination">
            <span>第 {data?.page ?? page} / {data?.totalPages ?? 1} 页</span>
            <label>每页
              <select aria-label="每页接口数" value={pageSize} onChange={(event) => changePageSize(Number(event.target.value))}>
                <option value={10}>10</option><option value={20}>20</option><option value={50}>50</option>
              </select>
            </label>
            <button type="button" className="button ghost small" disabled={loading || (data?.page ?? page) <= 1} onClick={() => setPage((current) => Math.max(1, current - 1))}>上一页</button>
            <button type="button" className="button ghost small" disabled={loading || (data?.page ?? page) >= (data?.totalPages ?? 1)} onClick={() => setPage((current) => current + 1)}>下一页</button>
          </div>
        </div>
      ) : null}

      {!loading && slowRequests.length > 0 ? (
        <div className="api-performance-table-section">
          <div className="api-performance-table-heading">
            <h3>最慢请求（Top {slowRequests.length}）</h3>
            <span className="muted">当前时间范围内耗时最高的单个请求</span>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="最慢 API 请求">
              <thead><tr><th>时间</th><th>方法</th><th>API 接口</th><th>参数</th><th>耗时</th><th>状态码</th></tr></thead>
              <tbody>
                {slowRequests.map((item, index) => (
                  <tr key={`${item.requestedAtUtc}-${item.method}-${item.path}-${index}`}>
                    <td>{formatDateTime(item.requestedAtUtc)}</td>
                    <td>{item.method}</td>
                    <td><code title={item.path}>{item.path}</code></td>
                    <td><code className="api-performance-query" title={item.queryString ?? ""}>{item.queryString || "—"}</code></td>
                    <td><Duration value={item.durationMs} /></td>
                    <td>{item.statusCode}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
    </section>
  );
}
