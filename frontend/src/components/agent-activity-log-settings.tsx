import { usePagedLogQuery } from "../hooks/use-paged-log-query";
import { formatDateTime } from "../lib/format";

type AgentActivityLogItem = {
  id: number;
  projectName: string;
  agentName: string;
  issueKey: string | null;
  processedAtUtc: string;
  startedAtUtc: string;
  finishedAtUtc: string;
  summary: string | null;
  createdAtUtc: string;
};

type AgentActivityLogPage = {
  items: AgentActivityLogItem[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
};

/** AP-220：Agent 处理日志表格列，均可点击表头排序。 */
const COLUMNS: { key: string; label: string }[] = [
  { key: "processedAt", label: "处理时间" },
  { key: "agentName", label: "Agent 名称" },
  { key: "projectName", label: "项目名称" },
  { key: "startedAt", label: "开始时间" },
  { key: "finishedAt", label: "结束时间" },
];

function defaultSortDir(key: string): "asc" | "desc" {
  return key === "processedAt" || key === "startedAt" || key === "finishedAt" ? "desc" : "asc";
}

/** AP-220：全局设置页「Agent 处理日志」：展示处理时间、Agent 名称、项目名称、起止时间与处理说明，支持搜索、排序与分页。 */
export default function AgentActivityLogSettings() {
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
  } = usePagedLogQuery<AgentActivityLogPage>("/agent-activity-logs", {
    defaultSortDir,
    initialSortBy: "processedAt",
    initialPageSize: 20,
  });

  const items = data?.items ?? [];

  return (
    <section
      className="panel nav-settings-panel api-performance agent-activity-logs"
      id="settings-agent-activity-logs"
      aria-label="Agent 处理日志列表"
    >
      <div className="api-performance-heading">
        <div>
          <h2>Agent 处理日志</h2>
          <p className="muted">
            记录各 Agent 处理工单的处理时间、Agent 名称、项目名称与起止时间，可按关键词搜索并点击表头排序。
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
            aria-label="搜索 Agent 处理日志"
            placeholder="搜索 Agent 名称、项目名称、工单或处理说明"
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
      {loading ? <p className="muted api-performance-loading">正在加载 Agent 处理日志…</p> : null}
      {!loading && !error && items.length === 0 ? (
        <p className="empty-state api-performance-empty">当前条件下暂无 Agent 处理日志。</p>
      ) : null}

      {items.length > 0 ? (
        <div className="api-performance-table-section">
          <div className="api-performance-table-heading">
            <h3>处理记录</h3>
            <span className="muted">共 {data?.total ?? 0} 条记录</span>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table api-performance-table" aria-label="Agent 处理日志列表">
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
                  <th>处理说明</th>
                </tr>
              </thead>
              <tbody>
                {items.map((item) => (
                  <tr key={item.id} className="agent-activity-log-row">
                    <td title={item.processedAtUtc}>{formatDateTime(item.processedAtUtc)}</td>
                    <td>{item.agentName}</td>
                    <td>
                      {item.projectName}
                      {item.issueKey ? (
                        <code className="agent-activity-issue" title={item.issueKey}>
                          {item.issueKey}
                        </code>
                      ) : null}
                    </td>
                    <td title={item.startedAtUtc}>{formatDateTime(item.startedAtUtc)}</td>
                    <td title={item.finishedAtUtc}>{formatDateTime(item.finishedAtUtc)}</td>
                    <td title={item.summary ?? ""}>{item.summary || "—"}</td>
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
                aria-label="每页 Agent 处理日志数"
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
