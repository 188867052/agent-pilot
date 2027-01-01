import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SystemMonitorSettings from "./system-monitor-settings";

const mb = 1024 * 1024;
const payload = {
  collectedAtUtc: "2026-12-26T01:02:05Z",
  platform: "Linux",
  osDescription: "Ubuntu 26.04 LTS (X64)",
  uptimeSeconds: 3725,
  sampleIntervalSeconds: 2,
  cpu: { usagePercent: 23.4, processUsagePercent: 12.5, processorCount: 4, source: "/proc/stat" },
  memory: {
    totalBytes: 8192 * mb,
    usedBytes: 3072 * mb,
    availableBytes: 5120 * mb,
    usagePercent: 37.5,
    processWorkingSetBytes: 180 * mb,
  },
  network: {
    receiveBytesPerSecond: 2048,
    sendBytesPerSecond: 1024,
    totalReceivedBytes: 2048 * mb,
    totalSentBytes: 1024 * mb,
    interfaces: [{ name: "eth0", receivedBytes: 2048 * mb, sentBytes: 1024 * mb }],
  },
  database: {
    provider: "SqlServer",
    path: "/var/opt/mssql/data/agent-pilot.mdf",
    fileSizeBytes: 400 * mb,
    walSizeBytes: 112 * mb,
    shmSizeBytes: 0,
    totalSizeBytes: 512 * mb,
    lastModifiedUtc: "2026-12-26T01:00:00Z",
    diskTotalBytes: 100 * 1024 * mb,
    diskFreeBytes: 60 * 1024 * mb,
  },
  disks: [
    {
      mountPoint: "/",
      device: "/dev/vda1",
      fileSystem: "xfs",
      role: "system",
      totalBytes: 100 * 1024 * mb,
      usedBytes: 20 * 1024 * mb,
      freeBytes: 80 * 1024 * mb,
      usagePercent: 20,
    },
    {
      mountPoint: "/data",
      device: "/dev/vdb",
      fileSystem: "ext4",
      role: "data",
      totalBytes: 196 * 1024 * mb,
      usedBytes: 10 * 1024 * mb,
      freeBytes: 186 * 1024 * mb,
      usagePercent: 5.1,
    },
  ],
  selfProcess: {
    pid: 144199,
    name: "agent-pilot",
    workingSetBytes: 180 * mb,
    privateBytes: 220 * mb,
    threads: 27,
    managedHeapBytes: 64 * mb,
  },
  topProcesses: [
    { pid: 144199, name: "agent-pilot", workingSetBytes: 180 * mb, privateBytes: 220 * mb, threads: 27 },
    { pid: 53130, name: "sqlservr", workingSetBytes: 3200 * mb, privateBytes: 15900 * mb, threads: 93 },
  ],
  history: [
    {
      atUtc: "2026-12-26T01:02:01Z",
      cpuPercent: 20,
      memoryPercent: 36,
      receiveBytesPerSecond: 1024,
      sendBytesPerSecond: 512,
    },
    {
      atUtc: "2026-12-26T01:02:03Z",
      cpuPercent: 23.4,
      memoryPercent: 37.5,
      receiveBytesPerSecond: 2048,
      sendBytesPerSecond: 1024,
    },
  ],
};

describe("SystemMonitorSettings", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => payload,
      })),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AP-214 返工: 与 QuantHub /admin/system 一致展示 CPU / 内存 / 网络 / 数据库、历史曲线、Top 进程与数据库磁盘明细", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <SystemMonitorSettings />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByTestId("monitor-host-cpu")).toBeTruthy());
    expect(screen.getByText("系统监控")).toBeTruthy();
    expect(screen.getByTestId("monitor-host-cpu").textContent).toContain("23.4%");
    expect(screen.getByTestId("monitor-host-cpu").textContent).toContain("4 核");
    expect(screen.getByTestId("monitor-host-cpu").textContent).toContain("12.5%");
    expect(screen.getByTestId("monitor-memory").textContent).toContain("37.5%");
    expect(screen.getByTestId("monitor-network").textContent).toContain("2.0 KB/s");
    expect(screen.getByTestId("monitor-database").textContent).toContain("512.0 MB");
    expect(screen.getByTestId("monitor-database").textContent).toContain("400.0 MB");

    // 历史曲线与 Top 进程表
    expect(screen.getByText("CPU 使用率")).toBeTruthy();
    expect(screen.getByText("内存使用率")).toBeTruthy();
    expect(screen.getByText("网络吞吐（↓ 接收 / ↑ 发送）")).toBeTruthy();
    expect(screen.getByText("内存占用 Top 10 进程")).toBeTruthy();
    const table = screen.getByRole("table", { name: "内存占用 Top 10 进程" });
    expect(table.textContent).toContain("agent-pilot");
    expect(table.textContent).toContain("本服务");
    expect(table.textContent).toContain("sqlservr");

    // 数据库与网卡明细
    expect(screen.getByText("/var/opt/mssql/data/agent-pilot.mdf")).toBeTruthy();
    expect(screen.getByText("数据库与磁盘")).toBeTruthy();
    expect(screen.getByText("网卡累计流量")).toBeTruthy();
    expect(screen.getByText("Ubuntu 26.04 LTS (X64)")).toBeTruthy();
  });

  it("AP-250: 展示系统盘与数据盘容量、设备与使用率", async () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <SystemMonitorSettings />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByRole("table", { name: "磁盘容量" })).toBeTruthy());
    expect(screen.getByText("磁盘容量（系统盘 / 数据盘）")).toBeTruthy();
    expect(screen.getByText("2 个磁盘卷 · 数据盘 1 个")).toBeTruthy();
    const dataRow = screen.getByTestId("disk-row-/data");
    expect(dataRow.textContent).toContain("数据盘");
    expect(dataRow.textContent).toContain("/dev/vdb");
    expect(dataRow.textContent).toContain("ext4");
    expect(dataRow.textContent).toContain("196.0 GB");
    expect(dataRow.textContent).toContain("10.0 GB");
    expect(dataRow.textContent).toContain("186.0 GB");
    expect(dataRow.textContent).toContain("5.1%");
    const systemRow = screen.getByTestId("disk-row-/");
    expect(systemRow.textContent).toContain("系统盘");
    expect(systemRow.textContent).toContain("/dev/vda1");
    expect(systemRow.textContent).toContain("20.0%");
  });

  it("AP-250: 后端未返回磁盘列表时给出空态提示", async () => {
    const payloadWithoutDisks = { ...payload } as Record<string, unknown>;
    delete payloadWithoutDisks.disks;
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => payloadWithoutDisks })),
    );
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={queryClient}>
        <SystemMonitorSettings />
      </QueryClientProvider>,
    );

    await waitFor(() => expect(screen.getByText("未采集到磁盘卷信息。")).toBeTruthy());
    expect(screen.getByText("0 个磁盘卷")).toBeTruthy();
  });
});
