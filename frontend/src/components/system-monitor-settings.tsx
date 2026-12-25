import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest } from "../api";

type DiskUsage = {
  name: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
};

type SystemMetrics = {
  hostName: string;
  osDescription: string;
  frameworkDescription: string;
  startedAtUtc: string;
  uptimeSeconds: number;
  processorCount: number;
  hostCpuPercent: number;
  load1: number;
  load5: number;
  load15: number;
  processCpuPercent: number;
  processThreads: number;
  processOpenFiles: number;
  workingSetBytes: number;
  privateMemoryBytes: number;
  managedHeapBytes: number;
  gen0Collections: number;
  gen1Collections: number;
  gen2Collections: number;
  systemTotalMemoryBytes: number;
  systemAvailableMemoryBytes: number;
  memoryUsagePercent: number;
  disks: DiskUsage[];
  networkRxBytes: number;
  networkTxBytes: number;
  networkRxBytesPerSecond: number;
  networkTxBytesPerSecond: number;
  databaseName: string;
  databaseHealthy: boolean;
  databaseLatencyMs: number;
  databaseSizeBytes: number;
  databaseSessions: number;
  databaseServerVersion: string;
  requestsLast5Min: number;
  requestErrorsLast5Min: number;
  averageRequestMsLast5Min: number;
  maxRequestMsLast5Min: number;
  collectedAtUtc: string;
};

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value.toFixed(value >= 10 || unit === 0 ? 0 : 1)} ${units[unit]}`;
}

function formatRate(bytesPerSecond: number): string {
  return `${formatBytes(bytesPerSecond)}/s`;
}

function formatUptime(seconds: number): string {
  const total = Math.max(0, Math.floor(seconds));
  const days = Math.floor(total / 86400);
  const hours = Math.floor((total % 86400) / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const secs = total % 60;
  return days > 0
    ? `${days} 天 ${hours} 小时 ${minutes} 分`
    : `${hours} 小时 ${minutes} 分 ${secs} 秒`;
}

/** AP-214：系统监控模块，实时展示服务进程、主机资源、网络、数据库与 API 请求状态。 */
export default function SystemMonitorSettings() {
  const queryClient = useQueryClient();
  const { data, isLoading, error, refetch } = useQuery({
    queryKey: ["system-metrics"],
    queryFn: () => apiRequest<SystemMetrics>("/system/metrics"),
    refetchInterval: 5000
  });

  return (
    <section className="panel nav-settings-panel" id="settings-system-monitor" aria-label="系统监控">
      <div className="panel-header">
        <h2>系统监控</h2>
        <button type="button" className="button ghost small" onClick={() => { void queryClient.invalidateQueries({ queryKey: ["system-metrics"] }); void refetch(); }}>
          立即刷新
        </button>
      </div>
      <p className="muted">实时查看主机与进程 CPU、内存、负载、磁盘、网络吞吐、数据库状态与最近 5 分钟 API 请求，每 5 秒自动刷新。</p>
      {error && <p className="muted" role="alert" style={{ color: "var(--danger, #dc2626)" }}>系统指标加载失败：{error instanceof Error ? error.message : String(error)}</p>}
      {isLoading && !data && <p className="muted">正在采集系统指标…</p>}
      {data && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card" data-testid="monitor-host-cpu">
              <span className="kpi-label">主机 CPU</span>
              <strong>{data.hostCpuPercent.toFixed(1)}%</strong>
              <span className="muted">{data.processorCount} 核 · 进程 {data.processCpuPercent.toFixed(1)}%</span>
            </div>
            <div className="kpi-card" data-testid="monitor-memory">
              <span className="kpi-label">系统内存占用</span>
              <strong>{data.memoryUsagePercent.toFixed(1)}%</strong>
              <span className="muted">{formatBytes(data.systemTotalMemoryBytes - data.systemAvailableMemoryBytes)} / {formatBytes(data.systemTotalMemoryBytes)}</span>
            </div>
            <div className="kpi-card" data-testid="monitor-load">
              <span className="kpi-label">系统负载（1 / 5 / 15 分钟）</span>
              <strong>{data.load1.toFixed(2)}</strong>
              <span className="muted">5 分钟 {data.load5.toFixed(2)} · 15 分钟 {data.load15.toFixed(2)}</span>
            </div>
            <div className="kpi-card" data-testid="monitor-database">
              <span className="kpi-label">数据库连接</span>
              <strong>{data.databaseHealthy ? "正常" : "异常"}</strong>
              <span className="muted">数据库 {data.databaseName} · 响应 {data.databaseLatencyMs.toFixed(2)} ms</span>
            </div>
            <div className="kpi-card" data-testid="monitor-uptime">
              <span className="kpi-label">服务运行时长</span>
              <strong>{formatUptime(data.uptimeSeconds)}</strong>
              <span className="muted">启动于 {new Date(data.startedAtUtc).toLocaleString("zh-CN")}</span>
            </div>
            <div className="kpi-card" data-testid="monitor-network">
              <span className="kpi-label">网络吞吐</span>
              <strong>↓ {formatRate(data.networkRxBytesPerSecond)}</strong>
              <span className="muted">↑ {formatRate(data.networkTxBytesPerSecond)} · 累计 ↓ {formatBytes(data.networkRxBytes)} / ↑ {formatBytes(data.networkTxBytes)}</span>
            </div>
            <div className="kpi-card" data-testid="monitor-process">
              <span className="kpi-label">进程线程与句柄</span>
              <strong>{data.processThreads} 线程</strong>
              <span className="muted">打开文件 {data.processOpenFiles} · 托管堆 {formatBytes(data.managedHeapBytes)}</span>
            </div>
            <div className="kpi-card" data-testid="monitor-requests">
              <span className="kpi-label">最近 5 分钟 API 请求</span>
              <strong>{data.requestsLast5Min} 次</strong>
              <span className="muted">平均 {data.averageRequestMsLast5Min.toFixed(1)} ms · 失败 {data.requestErrorsLast5Min} · 峰值 {data.maxRequestMsLast5Min} ms</span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table" aria-label="系统信息">
              <tbody>
                <tr><th>主机</th><td>{data.hostName}</td></tr>
                <tr><th>操作系统</th><td>{data.osDescription}</td></tr>
                <tr><th>运行时</th><td>{data.frameworkDescription}</td></tr>
                <tr><th>CPU 核心数</th><td>{data.processorCount}</td></tr>
                <tr><th>系统负载</th><td>1 分钟 {data.load1.toFixed(2)} / 5 分钟 {data.load5.toFixed(2)} / 15 分钟 {data.load15.toFixed(2)}</td></tr>
                <tr><th>进程工作集</th><td>{formatBytes(data.workingSetBytes)}</td></tr>
                <tr><th>进程私有内存</th><td>{formatBytes(data.privateMemoryBytes)}</td></tr>
                <tr><th>托管堆内存</th><td>{formatBytes(data.managedHeapBytes)}</td></tr>
                <tr><th>GC 回收次数</th><td>Gen0 {data.gen0Collections} · Gen1 {data.gen1Collections} · Gen2 {data.gen2Collections}</td></tr>
                <tr><th>进程线程数</th><td>{data.processThreads}</td></tr>
                <tr><th>打开文件句柄</th><td>{data.processOpenFiles}</td></tr>
                <tr><th>系统可用内存</th><td>{formatBytes(data.systemAvailableMemoryBytes)}</td></tr>
                <tr><th>采集时间</th><td>{new Date(data.collectedAtUtc).toLocaleString("zh-CN")}</td></tr>
              </tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table" aria-label="网络与数据库">
              <tbody>
                <tr><th>网络累计接收</th><td>{formatBytes(data.networkRxBytes)}</td></tr>
                <tr><th>网络累计发送</th><td>{formatBytes(data.networkTxBytes)}</td></tr>
                <tr><th>网络实时下行</th><td>{formatRate(data.networkRxBytesPerSecond)}</td></tr>
                <tr><th>网络实时上行</th><td>{formatRate(data.networkTxBytesPerSecond)}</td></tr>
                <tr><th>数据库服务</th><td>{data.databaseServerVersion || "—"}</td></tr>
                <tr><th>数据库大小</th><td>{formatBytes(data.databaseSizeBytes)}</td></tr>
                <tr><th>数据库活跃会话</th><td>{data.databaseSessions}</td></tr>
                <tr><th>数据库查询延迟</th><td>{data.databaseLatencyMs.toFixed(2)} ms</td></tr>
                <tr><th>近 5 分钟 API 请求</th><td>{data.requestsLast5Min} 次（失败 {data.requestErrorsLast5Min} 次，平均 {data.averageRequestMsLast5Min.toFixed(1)} ms，峰值 {data.maxRequestMsLast5Min} ms）</td></tr>
              </tbody>
            </table>
          </div>
          {data.disks.length > 0 && (
            <div className="table-wrap">
              <table className="all-issues-table" aria-label="磁盘使用情况">
                <thead>
                  <tr><th>挂载点</th><th>总容量</th><th>可用</th><th>使用率</th></tr>
                </thead>
                <tbody>
                  {data.disks.map((disk) => (
                    <tr key={disk.name}>
                      <td>{disk.name}</td>
                      <td>{formatBytes(disk.totalBytes)}</td>
                      <td>{formatBytes(disk.freeBytes)}</td>
                      <td>{disk.usedPercent.toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </section>
  );
}
