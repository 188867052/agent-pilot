import { useEffect, useState } from "react";
import { apiRequest } from "../api";

type StatusDwellStat = {
  status: string;
  sampleCount: number;
  averageHours: number;
  p50Hours: number;
  p90Hours: number;
};

type BacklogBucket = {
  status: string;
  category: string;
  count: number;
  sortOrder: number;
};

type AgentDailyTrend = {
  date: string;
  totalRuns: number;
  successRuns: number;
  successRate: number;
  averageMinutes: number;
};

type BusinessMetrics = {
  projectKey: string | null;
  days: number;
  generatedAtUtc: string;
  statusDwell: StatusDwellStat[];
  backlog: BacklogBucket[];
  totalBacklog: number;
  agentTrend: AgentDailyTrend[];
  agentTotalRuns: number;
  agentSuccessRuns: number;
  agentSuccessRate: number;
  agentAverageMinutes: number;
};

type ProjectItem = { key: string; name: string };

/** AP-308：小时数易读格式（不足 1 小时显示分钟，其余保留 1 位小数）。 */
export function formatHours(hours: number): string {
  if (!Number.isFinite(hours) || hours < 0) return "—";
  if (hours < 1) return `${Math.round(hours * 60)} 分钟`;
  return `${hours.toFixed(1)} 小时`;
}

/** AP-308：分钟数易读格式。 */
export function formatMinutes(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) return "—";
  if (minutes < 60) return `${minutes.toFixed(1)} 分钟`;
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return m > 0 ? `${h} 小时 ${m} 分` : `${h} 小时`;
}

/** AP-308：比例格式化为百分比。 */
export function formatRate(rate: number): string {
  if (!Number.isFinite(rate)) return "—";
  return `${(rate * 100).toFixed(1)}%`;
}

/** AP-308：业务指标面板——状态停留时长、当前积压、Agent 处理成功率与耗时趋势，支持按项目与时间范围筛选。 */
export default function BusinessMetricsPanel() {
  const [projects, setProjects] = useState<ProjectItem[]>([]);
  const [projectKey, setProjectKey] = useState("");
  const [days, setDays] = useState(14);
  const [data, setData] = useState<BusinessMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    let cancelled = false;
    apiRequest<ProjectItem[]>("/projects")
      .then((items) => {
        if (!cancelled) setProjects(items);
      })
      .catch(() => {
        if (!cancelled) setProjects([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError("");
    const query = `/business-metrics?days=${days}${projectKey ? `&projectKey=${encodeURIComponent(projectKey)}` : ""}`;
    apiRequest<BusinessMetrics>(query)
      .then((result) => {
        if (!cancelled) {
          setData(result);
          setLoading(false);
        }
      })
      .catch((err: Error) => {
        if (!cancelled) {
          setError(err.message || "加载业务指标失败");
          setLoading(false);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [projectKey, days, reloadTick]);

  // AP-308 追修：已关闭列不计入当前积压，不参与条形图与最大刻度计算（仅在标题处标注其数量）。
  const closedBuckets = (data?.backlog ?? []).filter((item) => item.category === "Closed");
  const backlogBars = (data?.backlog ?? []).filter((item) => item.category !== "Closed");
  const closedTotal = closedBuckets.reduce((sum, item) => sum + item.count, 0);
  const maxBacklog = Math.max(1, ...backlogBars.map((item) => item.count));

  return (
    <section
      className="panel nav-settings-panel business-metrics"
      id="settings-business-metrics"
      aria-label="业务指标面板"
    >
      <div className="api-performance-heading">
        <div>
          <h2>业务指标</h2>
          <p className="muted">
            工单状态停留时长、当前积压量、Agent 处理成功率与耗时趋势（按 UTC 日期聚合）。全部由服务端 SQL
            聚合，可按项目与时间范围筛选。
          </p>
        </div>
        <div className="api-log-actions">
          <button
            type="button"
            className="button ghost small"
            disabled={loading}
            onClick={() => setReloadTick((v) => v + 1)}
          >
            刷新指标
          </button>
        </div>
      </div>

      <div className="api-performance-toolbar business-metrics-toolbar">
        <label className="business-metrics-filter">
          <span>项目</span>
          <select
            aria-label="按项目筛选业务指标"
            value={projectKey}
            onChange={(event) => setProjectKey(event.target.value)}
          >
            <option value="">全部项目</option>
            {projects.map((project) => (
              <option key={project.key} value={project.key}>
                {project.key} · {project.name}
              </option>
            ))}
          </select>
        </label>
        <label className="business-metrics-filter">
          <span>时间范围</span>
          <select
            aria-label="按时间范围筛选业务指标"
            value={days}
            onChange={(event) => setDays(Number(event.target.value))}
          >
            <option value={7}>最近 7 天</option>
            <option value={14}>最近 14 天</option>
            <option value={30}>最近 30 天</option>
            <option value={90}>最近 90 天</option>
          </select>
        </label>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          {error}
        </p>
      ) : null}
      {loading ? <p className="muted api-performance-loading">正在加载业务指标…</p> : null}

      {data && !loading && !error ? (
        <>
          <div className="business-metrics-cards">
            <div className="business-metric-card">
              <span className="muted">当前积压</span>
              <strong data-testid="metric-backlog">{data.totalBacklog}</strong>
              <span className="muted tiny">非「已关闭」状态的工单数</span>
            </div>
            <div className="business-metric-card">
              <span className="muted">Agent 处理成功率</span>
              <strong data-testid="metric-success-rate">{formatRate(data.agentSuccessRate)}</strong>
              <span className="muted tiny">
                {data.agentSuccessRuns} / {data.agentTotalRuns} 次处理已交付
              </span>
            </div>
            <div className="business-metric-card">
              <span className="muted">Agent 平均处理耗时</span>
              <strong data-testid="metric-avg-minutes">{formatMinutes(data.agentAverageMinutes)}</strong>
              <span className="muted tiny">按天平均耗时的均值</span>
            </div>
            <div className="business-metric-card">
              <span className="muted">状态停留样本</span>
              <strong>{data.statusDwell.reduce((sum, item) => sum + item.sampleCount, 0)}</strong>
              <span className="muted tiny">最近 {data.days} 天状态流转</span>
            </div>
          </div>

          <div className="api-performance-table-section">
            <div className="api-performance-table-heading">
              <h3>状态停留时长</h3>
              <span className="muted">共 {data.statusDwell.length} 个状态</span>
            </div>
            {data.statusDwell.length === 0 ? (
              <p className="empty-state">所选范围内暂无状态流转记录。</p>
            ) : (
              <div className="table-wrap">
                <table className="all-issues-table api-performance-table" aria-label="状态停留时长">
                  <thead>
                    <tr>
                      <th>状态</th>
                      <th>样本数</th>
                      <th>平均停留</th>
                      <th>P50</th>
                      <th>P90</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.statusDwell.map((item) => (
                      <tr key={item.status}>
                        <td>{item.status}</td>
                        <td>{item.sampleCount}</td>
                        <td title={`${item.averageHours} 小时`}>{formatHours(item.averageHours)}</td>
                        <td title={`${item.p50Hours} 小时`}>{formatHours(item.p50Hours)}</td>
                        <td title={`${item.p90Hours} 小时`}>{formatHours(item.p90Hours)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>

          <div className="api-performance-table-section">
            <div className="api-performance-table-heading">
              <h3>当前积压</h3>
              <span className="muted">
                合计 {data.totalBacklog}（不含已关闭{closedTotal > 0 ? `；已关闭列 ${closedTotal} 不计入` : ""}）
              </span>
            </div>
            {backlogBars.length === 0 ? (
              <p className="empty-state">暂无工单数据。</p>
            ) : (
              <ul className="business-metrics-backlog" aria-label="当前积压分布">
                {backlogBars.map((bucket) => (
                  <li key={bucket.status}>
                    <span className="business-metrics-backlog-label">{bucket.status}</span>
                    <span className="business-metrics-backlog-bar" aria-hidden="true">
                      <span style={{ width: `${Math.round((bucket.count / maxBacklog) * 100)}%` }} />
                    </span>
                    <span className="business-metrics-backlog-count">{bucket.count}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="api-performance-table-section">
            <div className="api-performance-table-heading">
              <h3>Agent 处理趋势</h3>
              <span className="muted">共 {data.agentTrend.length} 天有处理记录</span>
            </div>
            {data.agentTrend.length === 0 ? (
              <p className="empty-state">所选范围内暂无 Agent 处理日志。</p>
            ) : (
              <div className="table-wrap">
                <table className="all-issues-table api-performance-table" aria-label="Agent 处理趋势">
                  <thead>
                    <tr>
                      <th>日期</th>
                      <th>处理次数</th>
                      <th>成功</th>
                      <th>成功率</th>
                      <th>平均耗时</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.agentTrend.map((item) => (
                      <tr key={item.date}>
                        <td>{item.date}</td>
                        <td>{item.totalRuns}</td>
                        <td>{item.successRuns}</td>
                        <td>{formatRate(item.successRate)}</td>
                        <td title={`${item.averageMinutes} 分钟`}>{formatMinutes(item.averageMinutes)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
