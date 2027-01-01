import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { apiRequest } from "../api";

type MetricSample = {
  atUtc: string;
  cpuPercent: number;
  memoryPercent: number;
  receiveBytesPerSecond: number;
  sendBytesPerSecond: number;
};
type NetworkInterfaceStat = { name: string; receivedBytes: number; sentBytes: number };
type DiskVolume = {
  mountPoint: string;
  device: string;
  fileSystem: string;
  role: string;
  totalBytes: number;
  usedBytes: number;
  freeBytes: number;
  usagePercent: number;
};
type SystemMetrics = {
  collectedAtUtc: string;
  platform: string;
  osDescription: string;
  uptimeSeconds: number;
  sampleIntervalSeconds: number;
  cpu: { usagePercent: number; processUsagePercent: number; processorCount: number; source: string };
  memory: {
    totalBytes: number;
    usedBytes: number;
    availableBytes: number;
    usagePercent: number;
    processWorkingSetBytes: number;
  };
  network: {
    receiveBytesPerSecond: number;
    sendBytesPerSecond: number;
    totalReceivedBytes: number;
    totalSentBytes: number;
    interfaces: NetworkInterfaceStat[];
  };
  database: {
    provider: string;
    path: string;
    fileSizeBytes: number;
    walSizeBytes: number;
    shmSizeBytes: number;
    totalSizeBytes: number;
    lastModifiedUtc: string | null;
    diskTotalBytes: number;
    diskFreeBytes: number;
  };
  disks?: DiskVolume[];
  selfProcess: {
    pid: number;
    name: string;
    workingSetBytes: number;
    privateBytes: number;
    threads: number;
    managedHeapBytes: number;
  };
  topProcesses: Array<{ pid: number; name: string; workingSetBytes: number; privateBytes: number; threads: number }>;
  history: MetricSample[];
};

const REFRESH_OPTIONS = [
  [0, "暂停"],
  [3, "3 秒"],
  [5, "5 秒"],
  [10, "10 秒"],
  [30, "30 秒"],
] as const;

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  return [days ? `${days} 天` : "", hours ? `${hours} 小时` : "", `${minutes} 分钟`].filter(Boolean).join(" ");
}

function Sparkline({ values, max, secondaryValues }: { values: number[]; max: number; secondaryValues?: number[] }) {
  const width = 260;
  const height = 62;
  const pad = 4;
  const primary = values.length > 1 ? values : [0, ...values, 0];
  const secondary = secondaryValues && secondaryValues.length > 1 ? secondaryValues : null;
  const ceiling = Math.max(max, ...primary, ...(secondary ?? [0]), 1);
  const toPoints = (series: number[]) =>
    series
      .map((value, index) => {
        const x = pad + (index * (width - pad * 2)) / Math.max(1, series.length - 1);
        const y = height - pad - (Math.max(0, Math.min(value, ceiling)) / ceiling) * (height - pad * 2);
        return `${x.toFixed(1)},${y.toFixed(1)}`;
      })
      .join(" ");
  const primaryPoints = toPoints(primary);
  return (
    <svg className="monitor-sparkline" viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" aria-hidden="true">
      <polygon
        className="monitor-spark-area"
        points={`${pad},${height - pad} ${primaryPoints} ${width - pad},${height - pad}`}
      />
      {secondary ? <polyline className="monitor-spark-secondary" points={toPoints(secondary)} /> : null}
      <polyline className="monitor-spark-line" points={primaryPoints} />
    </svg>
  );
}

/** AP-214 返工：系统监控面板，内容与 QuantHub /admin/system 对齐（实时采样 4 项指标 + 3 条历史曲线 + Top 10 进程 + 数据库/网卡明细）。 */
export default function SystemMonitorSettings() {
  const queryClient = useQueryClient();
  const [refreshSeconds, setRefreshSeconds] = useState(5);
  const { data, isLoading, error, refetch, dataUpdatedAt } = useQuery({
    queryKey: ["system-metrics"],
    queryFn: () => apiRequest<SystemMetrics>("/system/metrics"),
    refetchInterval: refreshSeconds > 0 ? refreshSeconds * 1000 : false,
  });

  const history = data?.history ?? [];
  const cpuHistory = useMemo(() => history.map((sample) => sample.cpuPercent), [history]);
  const memoryHistory = useMemo(() => history.map((sample) => sample.memoryPercent), [history]);
  const rxHistory = useMemo(() => history.map((sample) => sample.receiveBytesPerSecond), [history]);
  const txHistory = useMemo(() => history.map((sample) => sample.sendBytesPerSecond), [history]);
  const networkPeak = useMemo(() => Math.max(1, ...rxHistory, ...txHistory), [rxHistory, txHistory]);
  const lastUpdated = dataUpdatedAt ? new Date(dataUpdatedAt).toLocaleTimeString("zh-CN", { hour12: false }) : "—";
  const disks = data?.disks ?? [];
  const dataDisks = disks.filter((disk) => disk.role !== "system");

  return (
    <section className="panel nav-settings-panel monitor-panel" id="settings-system-monitor" aria-label="系统监控">
      <div className="panel-header">
        <div>
          <h2>系统监控</h2>
          <p className="muted">
            实时查看服务器 CPU、内存、网络吞吐、数据库文件大小、系统盘 / 数据盘容量与内存占用 Top 10 进程。
          </p>
        </div>
        <div className="monitor-toolbar">
          <span className={`monitor-live${refreshSeconds === 0 ? " paused" : ""}`}>
            ● {refreshSeconds === 0 ? "已暂停" : "实时采集中"}
          </span>
          <span className="muted tiny">最后更新 {lastUpdated}</span>
          <span className="muted tiny">采样间隔 {data?.sampleIntervalSeconds ?? 2} 秒</span>
          <label className="monitor-refresh">
            自动刷新
            <select
              aria-label="自动刷新间隔"
              value={refreshSeconds}
              onChange={(event) => setRefreshSeconds(Number(event.target.value))}
            >
              {REFRESH_OPTIONS.map(([seconds, label]) => (
                <option value={seconds} key={seconds}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <button
            type="button"
            className="button ghost small"
            onClick={() => {
              void queryClient.invalidateQueries({ queryKey: ["system-metrics"] });
              void refetch();
            }}
          >
            立即刷新
          </button>
        </div>
      </div>

      {error ? (
        <p className="form-error" role="alert">
          系统指标加载失败：{error instanceof Error ? error.message : String(error)}
        </p>
      ) : null}
      {isLoading && !data ? <p className="muted">正在读取系统指标…</p> : null}

      {data ? (
        <>
          <div className="monitor-metric-grid">
            <article className="monitor-metric-card tone-lime" data-testid="monitor-host-cpu">
              <span className="monitor-metric-label">CPU 占用</span>
              <strong>{data.cpu.usagePercent.toFixed(1)}%</strong>
              <div className="monitor-progress">
                <span style={{ width: `${Math.max(0, Math.min(100, data.cpu.usagePercent))}%` }} />
              </div>
              <p className="muted tiny">
                进程 {data.cpu.processUsagePercent.toFixed(1)}% · {data.cpu.processorCount} 核 · {data.cpu.source}
              </p>
            </article>
            <article className="monitor-metric-card tone-blue" data-testid="monitor-memory">
              <span className="monitor-metric-label">内存占用</span>
              <strong>{data.memory.usagePercent.toFixed(1)}%</strong>
              <div className="monitor-progress">
                <span style={{ width: `${Math.max(0, Math.min(100, data.memory.usagePercent))}%` }} />
              </div>
              <p className="muted tiny">
                已用 {formatBytes(data.memory.usedBytes)} / {formatBytes(data.memory.totalBytes)} · 可用{" "}
                {formatBytes(data.memory.availableBytes)}
              </p>
            </article>
            <article className="monitor-metric-card tone-purple" data-testid="monitor-network">
              <span className="monitor-metric-label">网络吞吐</span>
              <strong>↓ {formatBytes(data.network.receiveBytesPerSecond)}/s</strong>
              <p className="muted tiny">
                ↑ {formatBytes(data.network.sendBytesPerSecond)}/s · 累计接收{" "}
                {formatBytes(data.network.totalReceivedBytes)}
              </p>
            </article>
            <article className="monitor-metric-card tone-amber" data-testid="monitor-database">
              <span className="monitor-metric-label">SQL Server 数据库文件大小</span>
              <strong>{formatBytes(data.database.totalSizeBytes)}</strong>
              <p className="muted tiny">
                数据文件 {formatBytes(data.database.fileSizeBytes)} · 日志文件 {formatBytes(data.database.walSizeBytes)}
              </p>
            </article>
          </div>

          <div className="monitor-chart-grid">
            <article className="monitor-chart-card">
              <div className="monitor-chart-head">
                <div>
                  <span>CPU 使用率</span>
                  <strong>{data.cpu.usagePercent.toFixed(1)}%</strong>
                </div>
                <span className="muted tiny">峰值 100%</span>
              </div>
              <Sparkline values={cpuHistory} max={100} />
              <div className="monitor-chart-foot">
                {cpuHistory.length} 个采样点 · 最近 {Math.round(cpuHistory.length * (data.sampleIntervalSeconds || 2))}{" "}
                秒
              </div>
            </article>
            <article className="monitor-chart-card">
              <div className="monitor-chart-head">
                <div>
                  <span>内存使用率</span>
                  <strong>{data.memory.usagePercent.toFixed(1)}%</strong>
                </div>
                <span className="muted tiny">峰值 100%</span>
              </div>
              <Sparkline values={memoryHistory} max={100} />
              <div className="monitor-chart-foot">
                {memoryHistory.length} 个采样点 · 最近{" "}
                {Math.round(memoryHistory.length * (data.sampleIntervalSeconds || 2))} 秒
              </div>
            </article>
            <article className="monitor-chart-card">
              <div className="monitor-chart-head">
                <div>
                  <span>网络吞吐（↓ 接收 / ↑ 发送）</span>
                  <strong>{formatBytes(data.network.receiveBytesPerSecond)}/s</strong>
                </div>
                <span className="muted tiny">峰值 {formatBytes(networkPeak)}/s</span>
              </div>
              <Sparkline values={rxHistory} secondaryValues={txHistory} max={networkPeak} />
              <div className="monitor-chart-foot">
                {rxHistory.length} 个采样点 · 最近 {Math.round(rxHistory.length * (data.sampleIntervalSeconds || 2))} 秒
              </div>
            </article>
          </div>

          <section className="monitor-detail-panel" aria-label="内存占用 Top 10 进程">
            <div className="monitor-detail-heading">
              <h3>内存占用 Top 10 进程</h3>
              <span className="muted tiny">
                API 进程 {data.selfProcess.pid} · {data.selfProcess.threads} 线程
              </span>
            </div>
            <ul className="monitor-detail-list">
              <li>
                <span>API 工作集</span>
                <em>{formatBytes(data.selfProcess.workingSetBytes)}</em>
              </li>
              <li>
                <span>API 私有内存</span>
                <em>{formatBytes(data.selfProcess.privateBytes)}</em>
              </li>
              <li>
                <span>托管堆</span>
                <em>{formatBytes(data.selfProcess.managedHeapBytes)}</em>
              </li>
              <li>
                <span>线程数</span>
                <em>{data.selfProcess.threads}</em>
              </li>
            </ul>
            {data.topProcesses.length === 0 ? (
              <p className="muted">暂未采集到进程数据。</p>
            ) : (
              <div className="table-wrap">
                <table className="all-issues-table" aria-label="内存占用 Top 10 进程">
                  <thead>
                    <tr>
                      <th>进程</th>
                      <th>PID</th>
                      <th>工作集</th>
                      <th>私有内存</th>
                      <th>线程</th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.topProcesses.map((item) => (
                      <tr key={item.pid} className={item.pid === data.selfProcess.pid ? "monitor-self-row" : undefined}>
                        <td>
                          <code>{item.name}</code>
                          {item.pid === data.selfProcess.pid ? (
                            <span className="monitor-self-tag"> · 本服务</span>
                          ) : null}
                        </td>
                        <td>{item.pid}</td>
                        <td>{formatBytes(item.workingSetBytes)}</td>
                        <td>{formatBytes(item.privateBytes)}</td>
                        <td>{item.threads}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <section className="monitor-detail-panel" aria-label="磁盘容量">
            <div className="monitor-detail-heading">
              <h3>磁盘容量（系统盘 / 数据盘）</h3>
              <span className="muted tiny">
                {disks.length} 个磁盘卷{dataDisks.length > 0 ? ` · 数据盘 ${dataDisks.length} 个` : ""}
              </span>
            </div>
            {disks.length === 0 ? (
              <p className="muted">未采集到磁盘卷信息。</p>
            ) : (
              <div className="table-wrap">
                <table className="all-issues-table" aria-label="磁盘容量">
                  <thead>
                    <tr>
                      <th>磁盘</th>
                      <th>挂载点</th>
                      <th>设备</th>
                      <th>文件系统</th>
                      <th>总量</th>
                      <th>已用</th>
                      <th>可用</th>
                      <th>使用率</th>
                    </tr>
                  </thead>
                  <tbody>
                    {disks.map((disk) => (
                      <tr
                        key={disk.mountPoint}
                        data-testid={`disk-row-${disk.mountPoint}`}
                        className={disk.role === "system" ? undefined : "monitor-data-disk-row"}
                      >
                        <td>{disk.role === "system" ? "系统盘" : "数据盘"}</td>
                        <td>
                          <code>{disk.mountPoint}</code>
                        </td>
                        <td>
                          <code>{disk.device}</code>
                        </td>
                        <td>{disk.fileSystem || "—"}</td>
                        <td>{formatBytes(disk.totalBytes)}</td>
                        <td>{formatBytes(disk.usedBytes)}</td>
                        <td>{formatBytes(disk.freeBytes)}</td>
                        <td>
                          <span className="monitor-disk-usage">
                            <span className="monitor-progress">
                              <span style={{ width: `${Math.max(0, Math.min(100, disk.usagePercent))}%` }} />
                            </span>
                            <b>{disk.usagePercent.toFixed(1)}%</b>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          <div className="monitor-detail-grid">
            <section className="monitor-detail-panel" aria-label="数据库与磁盘">
              <div className="monitor-detail-heading">
                <h3>数据库与磁盘</h3>
                <span className="muted tiny">{data.database.provider}</span>
              </div>
              <ul className="monitor-detail-list">
                <li>
                  <span>文件路径</span>
                  <em title={data.database.path}>{data.database.path}</em>
                </li>
                <li>
                  <span>主文件大小</span>
                  <em>{formatBytes(data.database.fileSizeBytes)}</em>
                </li>
                <li>
                  <span>日志文件</span>
                  <em>{formatBytes(data.database.walSizeBytes)}</em>
                </li>
                <li>
                  <span>合计占用</span>
                  <em>{formatBytes(data.database.totalSizeBytes)}</em>
                </li>
                <li>
                  <span>最后修改</span>
                  <em>
                    {data.database.lastModifiedUtc
                      ? new Date(data.database.lastModifiedUtc).toLocaleString("zh-CN")
                      : "—"}
                  </em>
                </li>
                <li>
                  <span>磁盘总量</span>
                  <em>{formatBytes(data.database.diskTotalBytes)}</em>
                </li>
                <li>
                  <span>磁盘可用</span>
                  <em>{formatBytes(data.database.diskFreeBytes)}</em>
                </li>
                <li>
                  <span>进程内存</span>
                  <em>{formatBytes(data.memory.processWorkingSetBytes)}</em>
                </li>
              </ul>
            </section>
            <section className="monitor-detail-panel" aria-label="网卡累计流量">
              <div className="monitor-detail-heading">
                <h3>网卡累计流量</h3>
                <span className="muted tiny">{data.network.interfaces.length} 个接口</span>
              </div>
              {data.network.interfaces.length === 0 ? (
                <p className="muted">当前平台没有可统计的物理网卡。</p>
              ) : (
                <div className="table-wrap">
                  <table className="all-issues-table" aria-label="网卡累计流量">
                    <thead>
                      <tr>
                        <th>接口</th>
                        <th>接收</th>
                        <th>发送</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.network.interfaces.map((item) => (
                        <tr key={item.name}>
                          <td>
                            <code>{item.name}</code>
                          </td>
                          <td>{formatBytes(item.receivedBytes)}</td>
                          <td>{formatBytes(item.sentBytes)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <div className="monitor-runtime-bar">
                <span>
                  平台 <b>{data.platform}</b>
                </span>
                <span>
                  运行时间 <b>{formatUptime(data.uptimeSeconds)}</b>
                </span>
                <span>
                  采样点 <b>{history.length}</b>
                </span>
              </div>
              <p className="muted tiny monitor-runtime-note">{data.osDescription}</p>
            </section>
          </div>
        </>
      ) : null}
    </section>
  );
}
