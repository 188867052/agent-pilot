import { Link } from "react-router-dom";
import { usePagedLogQuery } from "../hooks/use-paged-log-query";
import { formatDateTime, parseServerDate } from "../lib/format";

type ReleaseLogItem = {
  id: number;
  projectName: string;
  releaseId: string | null;
  packageSizeBytes: number;
  startedAtUtc: string;
  finishedAtUtc: string;
  createdAtUtc: string;
  /** AP-254：网站不可用时间（毫秒）；AP-254 之前的历史发布没有实测数据，为 null。 */
  unavailableMs?: number | null;
  /** AP-266：发布环境（如「生产环境」）；AP-266 之前的历史记录为 null。 */
  environment?: string | null;
  /** AP-266：对应的 release 工单编号（如 AP-123），可在表格中点击跳转。 */
  releaseTicketKey?: string | null;
};

type ReleaseLogPage = {
  items: ReleaseLogItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

/** AP-219：Release 日志表格列，均可点击表头排序（AP-254 新增「网站不可用时间」列；AP-266 新增「环境」「Release 工单」列）。 */
const COLUMNS: { key: string; label: string }[] = [
  { key: "project", label: "项目名称" },
  { key: "environment", label: "环境" },
  { key: "ticket", label: "Release 工单" },
  { key: "packageSize", label: "包大小" },
  { key: "duration", label: "耗时" },
  { key: "unavailable", label: "网站不可用时间" },
  { key: "startedAt", label: "开始时间" },
  { key: "finishedAt", label: "结束时间" },
];

function defaultSortDir(key: string): "asc" | "desc" {
  return key === "startedAt" ||
    key === "finishedAt" ||
    key === "packageSize" ||
    key === "duration" ||
    key === "unavailable"
    ? "desc"
    : "asc";
}

/** AP-254：毫秒时长格式化为易读文本（如「3 秒」「1 分 5 秒」「850 毫秒」），耗时列与网站不可用时间列共用。 */
export function formatDurationMs(totalMs: number): string {
  if (!Number.isFinite(totalMs) || totalMs < 0) return "—";
  if (totalMs < 1000) return `${totalMs} 毫秒`;
  const totalSeconds = Math.round(totalMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  if (hours > 0) return minutes > 0 ? `${hours} 小时 ${minutes} 分` : `${hours} 小时`;
  if (minutes > 0) return seconds > 0 ? `${minutes} 分 ${seconds} 秒` : `${minutes} 分`;
  return `${seconds} 秒`;
}

/** AP-219 返工：按开始/结束时间计算发布耗时并格式化为易读文本（如「3 分 16 秒」）。 */
export function formatReleaseDuration(startedAtUtc: string, finishedAtUtc: string): string {
  // AP-310：与服务端/列表展示保持一致——无时区标识的 UTC 字符串按 UTC 解析（原先 Date.parse 会按浏览器本地时区，混用带 Z 与不带 Z 的数据会偏差 8 小时）。
  const startedDate = parseServerDate(startedAtUtc);
  const finishedDate = parseServerDate(finishedAtUtc);
  if (!startedDate || !finishedDate) return "—";
  const started = startedDate.getTime();
  const finished = finishedDate.getTime();
  if (finished < started) return "—";
  return formatDurationMs(finished - started);
}

/** AP-254：网站不可用时间格式化；历史发布未记录（null）时显示破折号。 */
export function formatUnavailableDuration(unavailableMs: number | null | undefined): string {
  if (unavailableMs === null || unavailableMs === undefined) return "—";
  return formatDurationMs(unavailableMs);
}

/** AP-219：字节数格式化为易读的包大小（B / KB / MB / GB）。 */
export function formatPackageSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 100 ? 0 : 1)} ${units[unitIndex]}`;
}

/** AP-219：全局设置页「Release 日志」：展示发布包大小、开始/结束时间与项目名称，支持搜索、排序与分页。 */
export default function ReleaseLogSettings() {
  // AP-277：搜索、排序、分页与刷新逻辑统一走 usePagedLogQuery。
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
  } = usePagedLogQuery<ReleaseLogPage>("/release-logs", {
    defaultSortDir,
    initialSortBy: "startedAt",
    initialPageSize: 20,
  });

  const items = data?.items ?? [];

  return (
    <section
      className="panel nav-settings-panel api-performance release-logs"
      id="settings-release-logs"
      aria-label="Release 日志列表"
    >
      <div className="api-performance-heading">
        <div>
          <h2>Release 日志</h2>
          <p className="muted">
            记录各项目发布包的发布环境、对应 Release
            工单、包大小、发布耗时与网站不可用时间（发布重启到健康检查通过的实测停机时长），可按项目名称、环境、Release
            工单或 Release 编号搜索，并点击表头排序。
          </p>
        </div>
        <div className="api-log-actions">
          <button type="button" className="button ghost small" disabled={loading} onClick={reload}>
            刷新日志
          </button>
        </div>
      </div>

      <div className="api-performance-toolbar">
        <form className="api-performance-search" onSubmit={submitSearch}>
          <input
            type="search"
            value={search}
            aria-label="搜索 Release 日志"
            placeholder="搜索项目名称 / 环境 / Release 工单 / Release 编号"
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
      {loading ? <p className="muted api-performance-loading">正在加载 Release 日志…</p> : null}
      {!loading && !error && items.length === 0 ? (
        <p className="empty-state api-performance-empty">当前条件下暂无 Release 日志。</p>
      ) : null}

      {items.length > 0 ? (
        <div className="api-performance-table-section">
          <div className="api-performance-table-heading">
            <h3>发布记录</h3>
            <span className="muted">共 {data?.total ?? 0} 条记录</span>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="Release 日志列表">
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
                  <tr key={item.id} className="release-log-row">
                    <td>
                      {item.projectName}
                      {item.releaseId ? (
                        <code className="release-log-id" title={item.releaseId}>
                          {item.releaseId}
                        </code>
                      ) : null}
                    </td>
                    <td
                      className="release-log-environment"
                      title={item.environment ?? "未记录（AP-266 之前的历史发布没有环境信息）"}
                    >
                      {item.environment ? <span className="release-log-env-badge">{item.environment}</span> : "—"}
                    </td>
                    <td className="release-log-ticket">
                      {item.releaseTicketKey ? (
                        <Link className="release-log-ticket-link" to={`/issues/${item.releaseTicketKey}`}>
                          {item.releaseTicketKey}
                        </Link>
                      ) : (
                        "—"
                      )}
                    </td>
                    <td title={`${item.packageSizeBytes} 字节`}>{formatPackageSize(item.packageSizeBytes)}</td>
                    <td title={`${item.startedAtUtc} → ${item.finishedAtUtc}`} className="release-log-duration">
                      {formatReleaseDuration(item.startedAtUtc, item.finishedAtUtc)}
                    </td>
                    <td
                      title={
                        item.unavailableMs === null || item.unavailableMs === undefined
                          ? "未记录（AP-254 之前的历史发布没有实测停机时长）"
                          : `发布重启服务至健康检查通过期间网站不可用，共 ${item.unavailableMs} 毫秒`
                      }
                      className="release-log-unavailable"
                    >
                      {formatUnavailableDuration(item.unavailableMs)}
                    </td>
                    <td title={item.startedAtUtc}>{formatDateTime(item.startedAtUtc)}</td>
                    <td title={item.finishedAtUtc}>{formatDateTime(item.finishedAtUtc)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="api-performance-pagination">
            <span>
              第 {data?.page ?? page} / {data?.totalPages ?? 1} 页
            </span>
            <label>
              每页
              <select
                aria-label="每页 Release 日志数"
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
