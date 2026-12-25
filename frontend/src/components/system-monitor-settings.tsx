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
  processCpuPercent: number;
  workingSetBytes: number;
  privateMemoryBytes: number;
  systemTotalMemoryBytes: number;
  systemAvailableMemoryBytes: number;
  memoryUsagePercent: number;
  disks: DiskUsage[];
  databaseName: string;
  databaseHealthy: boolean;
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

/** AP-214：系统监控模块，实时展示服务进程、主机资源与数据库状态。 */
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
      <p className="muted">实时查看服务进程 CPU、内存、磁盘、运行时长与数据库连接状态，每 5 秒自动刷新。</p>
      {error && <p className="muted" role="alert" style={{ color: "var(--danger, #dc2626)" }}>系统指标加载失败：{error instanceof Error ? error.message : String(error)}</p>}
      {isLoading && !data && <p className="muted">正在采集系统指标…</p>}
      {data && (
        <>
          <div className="kpi-grid">
            <div className="kpi-card" data-testid="monitor-cpu">
              <span className="kpi-label">进程 CPU</span>
              <strong>{data.processCpuPercent.toFixed(1)}%</strong>
              <span className="muted">进程占用（多核归一化）</span>
            </div>
            <div className="kpi-card" data-testid="monitor-memory">
              <span className="kpi-label">系统内存占用</span>
              <strong>{data.memoryUsagePercent.toFixed(1)}%</strong>
              <span className="muted">{formatBytes(data.systemTotalMemoryBytes - data.systemAvailableMemoryBytes)} / {formatBytes(data.systemTotalMemoryBytes)}</span>
            </div>
            <div className="kpi-card" data-testid="monitor-uptime">
              <span className="kpi-label">服务运行时长</span>
              <strong>{formatUptime(data.uptimeSeconds)}</strong>
              <span className="muted">启动于 {new Date(data.startedAtUtc).toLocaleString("zh-CN")}</span>
            </div>
            <div className="kpi-card" data-testid="monitor-database">
              <span className="kpi-label">数据库连接</span>
              <strong>{data.databaseHealthy ? "正常" : "异常"}</strong>
              <span className="muted">数据库 {data.databaseName}</span>
            </div>
          </div>
          <div className="table-wrap">
            <table className="all-issues-table" aria-label="系统信息">
              <tbody>
                <tr><th>主机</th><td>{data.hostName}</td></tr>
                <tr><th>操作系统</th><td>{data.osDescription}</td></tr>
                <tr><th>运行时</th><td>{data.frameworkDescription}</td></tr>
                <tr><th>进程工作集</th><td>{formatBytes(data.workingSetBytes)}</td></tr>
                <tr><th>进程私有内存</th><td>{formatBytes(data.privateMemoryBytes)}</td></tr>
                <tr><th>系统可用内存</th><td>{formatBytes(data.systemAvailableMemoryBytes)}</td></tr>
                <tr><th>采集时间</th><td>{new Date(data.collectedAtUtc).toLocaleString("zh-CN")}</td></tr>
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
