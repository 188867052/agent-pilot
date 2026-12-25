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
  processCpuPercent: 12.5,
  workingSetBytes: 180 * 1024 * 1024,
  privateMemoryBytes: 220 * 1024 * 1024,
  systemTotalMemoryBytes: 8 * 1024 * 1024 * 1024,
  systemAvailableMemoryBytes: 5 * 1024 * 1024 * 1024,
  memoryUsagePercent: 37.5,
  disks: [{ name: "/", totalBytes: 100 * 1024 * 1024 * 1024, freeBytes: 60 * 1024 * 1024 * 1024, usedPercent: 40 }],
  databaseName: "jira",
  databaseHealthy: true,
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

  it("AP-214: 展示系统监控 KPI、主机信息与磁盘使用情况", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <SystemMonitorSettings />
      </QueryClientProvider>
    );

    await waitFor(() => expect(screen.getByTestId("monitor-cpu")).toBeTruthy());
    expect(screen.getByText("系统监控")).toBeTruthy();
    expect(screen.getByTestId("monitor-cpu").textContent).toContain("12.5%");
    expect(screen.getByTestId("monitor-memory").textContent).toContain("37.5%");
    expect(screen.getByTestId("monitor-uptime").textContent).toContain("1 小时 2 分");
    expect(screen.getByTestId("monitor-database").textContent).toContain("正常");
    expect(screen.getByText("ap-server")).toBeTruthy();
    expect(screen.getByText(".NET 10.0.0")).toBeTruthy();
    expect(screen.getByText("40.0%")).toBeTruthy();
  });
});
