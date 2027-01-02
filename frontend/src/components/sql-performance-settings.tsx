import { useState } from "react";
import { usePagedLogQuery } from "../hooks/use-paged-log-query";
import { formatDateTime } from "../lib/format";
import { useSettingsPageSize } from "../lib/settings-pagination";
import { formatDuration } from "./api-performance-settings";
import Modal from "./modal";

const RANGES = [
  { value: "1h", label: "最近 1 小时" },
  { value: "24h", label: "最近 24 小时" },
  { value: "7d", label: "最近 7 天" },
  { value: "30d", label: "最近 30 天" },
];
const COLUMNS = [
  { key: "objectName", label: "数据库对象" },
  { key: "objectType", label: "类型" },
  { key: "executions", label: "执行次数" },
  { key: "failed", label: "失败" },
  { key: "avg", label: "平均" },
  { key: "p50", label: "P50" },
  { key: "p95", label: "P95" },
  { key: "p99", label: "P99" },
  { key: "max", label: "最大" },
  { key: "lastseen", label: "最近执行" },
];
/** AP-393 第三轮：最慢执行表格默认每页 10 条。 */
const SLOW_PAGE_SIZE = 10;
/** AP-393 第三轮：错误列单元格限制显示长度（含省略号），完整内容点击后在弹窗展示。 */
const ERROR_CELL_MAX_CHARS = 48;
const defaultSortDir = (key: string): "asc" | "desc" => (key === "objectName" || key === "objectType" ? "asc" : "desc");
const TYPE_LABELS: Record<string, string> = {
  StoredProcedure: "存储过程",
  View: "视图",
  Function: "函数",
  Trigger: "触发器",
  Sql: "SQL 语句",
};
const typeLabel = (type: string) => TYPE_LABELS[type] ?? type;

type Summary = {
  totalExecutions: number;
  failedExecutions: number;
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  slowExecutions: number;
  objectCount: number;
};
type SqlObject = {
  objectType: string;
  objectName: string;
  executions: number;
  failedExecutions: number;
  averageMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
  lastExecutedAtUtc: string;
};
type Execution = {
  executedAtUtc: string;
  objectType: string;
  objectName: string;
  durationMs: number;
  succeeded: boolean;
  operation: string | null;
  errorMessage: string | null;
};
type Response = {
  summary: Summary;
  objects: SqlObject[];
  slowExecutions: Execution[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

/** AP-393 第三轮：错误列限长，超长时截断并追加省略号。 */
export function truncateError(message: string | null | undefined, maxChars = ERROR_CELL_MAX_CHARS): string {
  if (!message) return "—";
  // 按字符（而非 UTF-16 码元）截断，避免把中文/emoji 截成半个。
  const chars = Array.from(message);
  if (chars.length <= maxChars) return message;
  return `${chars.slice(0, maxChars).join("")}…`;
}

function isErrorTruncated(message: string | null | undefined, maxChars = ERROR_CELL_MAX_CHARS): boolean {
  return !!message && Array.from(message).length > maxChars;
}

export default function SqlPerformanceSettings() {
  const [range, setRange] = useState("24h");
  // AP-354：每页条数存入数据库界面配置 settings-pagination，切换后立即保存。
  const [savedPageSize, savePageSize] = useSettingsPageSize("sqlPerformance");
  // AP-393：最慢执行表格的前端分页（默认每页 10 条）与错误详情弹窗。
  const [slowPage, setSlowPage] = useState(1);
  const [errorDetail, setErrorDetail] = useState<{
    objectName: string;
    executedAtUtc: string;
    message: string;
  } | null>(null);
  const {
    data,
    loading,
    error,
    search,
    setSearch,
    setPage,
    pageSize,
    changePageSize,
    sortBy,
    sortDir,
    toggleSort,
    sortIndicator,
    submitSearch,
    reload,
  } = usePagedLogQuery<Response>("/sql-performance", {
    defaultSortDir,
    initialSortBy: "p95",
    initialPageSize: savedPageSize,
    onPageSizeChange: savePageSize,
    filters: { range },
  });
  const summary = data?.summary;
  const metrics = [
    ["执行总数", String(summary?.totalExecutions ?? 0)],
    ["统计对象", String(summary?.objectCount ?? 0)],
    ["失败次数", String(summary?.failedExecutions ?? 0)],
    ["平均耗时", formatDuration(summary?.averageMs)],
    ["P95 耗时", formatDuration(summary?.p95Ms)],
    ["P99 耗时", formatDuration(summary?.p99Ms)],
    ["最大耗时", formatDuration(summary?.maxMs)],
    ["慢执行（≥1 秒）", String(summary?.slowExecutions ?? 0)],
  ];
  const slowExecutions = data?.slowExecutions ?? [];
  const slowTotalPages = Math.max(1, Math.ceil(slowExecutions.length / SLOW_PAGE_SIZE));
  const currentSlowPage = Math.min(slowPage, slowTotalPages);
  const slowPageItems = slowExecutions.slice((currentSlowPage - 1) * SLOW_PAGE_SIZE, currentSlowPage * SLOW_PAGE_SIZE);
  return (
    <section
      className="panel nav-settings-panel api-performance"
      id="settings-sql-performance"
      aria-label="SQL 性能统计"
    >
      <div className="api-performance-heading">
        <div>
          <h2>SQL 性能统计</h2>
          <p className="muted">
            统计整个项目的全部 SQL 执行情况：存储过程、视图、函数与所有直接 SQL
            语句（含增删改查）；为保护敏感信息，页面不展示执行参数。
          </p>
        </div>
        <button type="button" className="button ghost small" disabled={loading} onClick={reload}>
          刷新统计
        </button>
      </div>
      <div className="api-performance-summary" role="group" aria-label="SQL 性能摘要">
        {metrics.map(([label, value]) => (
          <div className="api-performance-metric" key={label}>
            <span>{label}</span>
            <strong>{value}</strong>
          </div>
        ))}
      </div>
      <div className="api-performance-toolbar">
        <form className="api-performance-search" onSubmit={submitSearch}>
          <input
            type="search"
            value={search}
            aria-label="搜索数据库对象"
            placeholder="搜索存储过程、视图、函数或 SQL 语句"
            onChange={(event) => setSearch(event.target.value)}
          />
          <button type="submit" className="button ghost small" disabled={loading}>
            搜索
          </button>
        </form>
        <label>
          <span className="sr-only">SQL 统计时间范围</span>
          <select
            aria-label="SQL 统计时间范围"
            value={range}
            onChange={(event) => {
              setRange(event.target.value);
              setPage(1);
              setSlowPage(1);
            }}
          >
            {RANGES.map((item) => (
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
      {loading ? <p className="muted">正在加载 SQL 性能统计…</p> : null}
      {!loading && !error && !data?.objects.length ? (
        <p className="empty-state api-performance-empty">当前时间范围内暂无 SQL 执行记录。</p>
      ) : null}
      {data?.objects.length ? (
        <div className="api-performance-table-section">
          <div className="api-performance-table-heading">
            <h3>按 SQL 对象统计</h3>
            <span className="muted">共 {data.total} 项</span>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="SQL 对象性能统计">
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
                {data.objects.map((item) => (
                  <tr key={`${item.objectType}:${item.objectName}`}>
                    <td>
                      <code title={item.objectName}>{item.objectName}</code>
                    </td>
                    <td>{typeLabel(item.objectType)}</td>
                    <td>{item.executions}</td>
                    <td>{item.failedExecutions}</td>
                    <td>{formatDuration(item.averageMs)}</td>
                    <td>{formatDuration(item.p50Ms)}</td>
                    <td>{formatDuration(item.p95Ms)}</td>
                    <td>{formatDuration(item.p99Ms)}</td>
                    <td>{formatDuration(item.maxMs)}</td>
                    <td>{formatDateTime(item.lastExecutedAtUtc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="api-performance-pagination">
            <span>
              第 {data.page} / {data.totalPages} 页
            </span>
            <label>
              每页
              <select
                aria-label="每页对象数"
                value={pageSize}
                onChange={(event) => changePageSize(Number(event.target.value))}
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </label>
            <button
              type="button"
              className="button ghost small"
              disabled={loading || data.page <= 1}
              onClick={() => setPage((current) => Math.max(1, current - 1))}
            >
              上一页
            </button>
            <button
              type="button"
              className="button ghost small"
              disabled={loading || data.page >= data.totalPages}
              onClick={() => setPage((current) => current + 1)}
            >
              下一页
            </button>
          </div>
        </div>
      ) : null}
      {slowExecutions.length ? (
        <div className="api-performance-table-section">
          <div className="api-performance-table-heading">
            <h3>最慢执行（Top {slowExecutions.length}）</h3>
            <span className="muted">当前时间范围内耗时最高的单次执行</span>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table slow-executions-table" aria-label="最慢 SQL 执行">
              <thead>
                <tr>
                  <th>时间</th>
                  <th>数据库对象</th>
                  <th>类型</th>
                  <th>操作</th>
                  <th>耗时</th>
                  <th>结果</th>
                  <th>错误</th>
                </tr>
              </thead>
              <tbody>
                {slowPageItems.map((item, index) => {
                  const truncated = isErrorTruncated(item.errorMessage);
                  const errorText = truncateError(item.errorMessage);
                  return (
                    <tr key={`${item.executedAtUtc}-${item.objectName}-${index}`}>
                      <td>{formatDateTime(item.executedAtUtc)}</td>
                      <td>
                        <code>{item.objectName}</code>
                      </td>
                      <td>{typeLabel(item.objectType)}</td>
                      <td>{item.operation || "—"}</td>
                      <td>{formatDuration(item.durationMs)}</td>
                      <td>{item.succeeded ? "成功" : "失败"}</td>
                      <td className="slow-execution-error-cell">
                        {truncated ? (
                          <button
                            type="button"
                            className="slow-execution-error-text slow-execution-error-truncated"
                            title={item.errorMessage ?? ""}
                            aria-label={`查看完整错误信息：${item.objectName}`}
                            onClick={() =>
                              setErrorDetail({
                                objectName: item.objectName,
                                executedAtUtc: item.executedAtUtc,
                                message: item.errorMessage ?? "",
                              })
                            }
                          >
                            {errorText}
                          </button>
                        ) : (
                          <span className="slow-execution-error-text" title={item.errorMessage ?? ""}>
                            {errorText}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="api-performance-pagination slow-executions-pagination">
            <span>
              第 {currentSlowPage} / {slowTotalPages} 页（共 {slowExecutions.length} 条，每页 {SLOW_PAGE_SIZE} 条）
            </span>
            <button
              type="button"
              className="button ghost small"
              disabled={currentSlowPage <= 1}
              onClick={() => setSlowPage((current) => Math.max(1, current - 1))}
            >
              上一页
            </button>
            <button
              type="button"
              className="button ghost small"
              disabled={currentSlowPage >= slowTotalPages}
              onClick={() => setSlowPage((current) => Math.min(slowTotalPages, current + 1))}
            >
              下一页
            </button>
          </div>
        </div>
      ) : null}
      {errorDetail ? (
        <Modal
          title="错误详情"
          subtitle={`${errorDetail.objectName} · ${formatDateTime(errorDetail.executedAtUtc)}`}
          onClose={() => setErrorDetail(null)}
        >
          <pre className="slow-execution-error-detail">{errorDetail.message}</pre>
        </Modal>
      ) : null}
    </section>
  );
}
