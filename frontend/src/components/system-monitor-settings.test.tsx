import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SystemMonitorSettings from "./system-monitor-settings";

const payload = {
  hostName: "ap-server",
  osDescription: "Linux 6.8",
  frameworkDescription: ".NET 10.0.0",
  startedAtUtc: "2026-12-26T00:00:00Z",
  uptimeSeconds: 3725,
  processorCount: 4,
  hostCpuPercent: 23.4,
  load1: 0.42,
  load5: 0.38,
  load15: 0.31,
  processCpuPercent: 12.5,
  processThreads: 27,
  processOpenFiles: 88,
  workingSetBytes: 180 * 1024 * 1024,
  privateMemoryBytes: 220 * 1024 * 1024,
  managedHeapBytes: 64 * 1024 * 1024,
  gen0Collections: 12,
  gen1Collections: 3,
  gen2Collections: 1,
  systemTotalMemoryBytes: 8 * 1024 * 1024 * 1024,
  systemAvailableMemoryBytes: 5 * 1024 * 1024 * 1024,
  memoryUsagePercent: 37.5,
  disks: [{ name: "/", totalBytes: 100 * 1024 * 1024 * 1024, freeBytes: 60 * 1024 * 1024 * 1024, usedPercent: 40 }],
  networkRxBytes: 2 * 1024 * 1024 * 1024,
  networkTxBytes: 1024 * 1024 * 1024,
  networkRxBytesPerSecond: 2048,
  networkTxBytesPerSecond: 1024,
  databaseName: "jira",
  databaseHealthy: true,
  databaseLatencyMs: 2.35,
  databaseSizeBytes: 512 * 1024 * 1024,
  databaseSessions: 7,
  databaseServerVersion: "Developer Edition 16.0.1000.6",
  requestsLast5Min: 42,
  requestErrorsLast5Min: 1,
  averageRequestMsLast5Min: 18.7,
  maxRequestMsLast5Min: 120,
  collectedAtUtc: "2026-12-26T01:02:05Z"
};

describe("SystemMonitorSettings", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload
    })));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AP-214 打回: 展示主机 CPU、负载、网络吞吐、进程线程、数据库详情与最近 5 分钟 API 请求", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <SystemMonitorSettings />
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByTestId("monitor-host-cpu")).toBeTruthy());
    expect(screen.getByText("系统监控")).toBeTruthy();
    expect(screen.getByTestId("monitor-host-cpu").textContent).toContain("23.4%");
    expect(screen.getByTestId("monitor-host-cpu").textContent).toContain("4 核");
    expect(screen.getByTestId("monitor-host-cpu").textContent).toContain("12.5%");
    expect(screen.getByTestId("monitor-memory").textContent).toContain("37.5%");
    expect(screen.getByTestId("monitor-load").textContent).toContain("0.42");
    expect(screen.getByTestId("monitor-load").textContent).toContain("0.38");
    expect(screen.getByTestId("monitor-uptime").textContent).toContain("1 小时 2 分");
    expect(screen.getByTestId("monitor-database").textContent).toContain("正常");
    expect(screen.getByTestId("monitor-database").textContent).toContain("2.35 ms");
    expect(screen.getByTestId("monitor-network").textContent).toContain("2.0 KB/s");
    expect(screen.getByTestId("monitor-process").textContent).toContain("27 线程");
    expect(screen.getByTestId("monitor-process").textContent).toContain("打开文件 88");
    expect(screen.getByTestId("monitor-requests").textContent).toContain("42 次");
    expect(screen.getByTestId("monitor-requests").textContent).toContain("平均 18.7 ms");
    expect(screen.getByTestId("monitor-requests").textContent).toContain("失败 1");
    expect(screen.getByText("ap-server")).toBeTruthy();
    expect(screen.getByText(".NET 10.0.0")).toBeTruthy();
    expect(screen.getByText("40.0%")).toBeTruthy();
    expect(screen.getByText("Developer Edition 16.0.1000.6")).toBeTruthy();
    expect(screen.getByText("Gen0 12 · Gen1 3 · Gen2 1")).toBeTruthy();
    expect(screen.getByText("近 5 分钟 API 请求").parentElement?.textContent).toContain("失败 1 次");
  });
});
