import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import BusinessMetricsPanel, { formatHours, formatMinutes, formatRate } from "./business-metrics-panel";

const projects = [
  { key: "AP", name: "Agent Pilot" },
  { key: "WS", name: "我的工作台" },
];

const metrics = {
  projectKey: null,
  days: 14,
  generatedAtUtc: "2026-12-29T09:00:00Z",
  statusDwell: [
    { status: "In Progress", sampleCount: 12, averageHours: 5.5, p50Hours: 4.2, p90Hours: 12.8 },
    { status: "Pending Verification", sampleCount: 8, averageHours: 0.75, p50Hours: 0.5, p90Hours: 1.4 },
  ],
  backlog: [
    { status: "Todo", category: "Todo", count: 3, sortOrder: 2 },
    { status: "In Progress", category: "InProgress", count: 1, sortOrder: 3 },
    { status: "Closed", category: "Closed", count: 20, sortOrder: 7 },
  ],
  totalBacklog: 4,
  agentTrend: [
    { date: "2026-12-28", totalRuns: 4, successRuns: 3, successRate: 0.75, averageMinutes: 25 },
    { date: "2026-12-29", totalRuns: 2, successRuns: 2, successRate: 1, averageMinutes: 95 },
  ],
  agentTotalRuns: 6,
  agentSuccessRuns: 5,
  agentSuccessRate: 0.8333,
  agentAverageMinutes: 60,
};

function mockFetch(metricsPayload: unknown = metrics, fail = false) {
  const calls: string[] = [];
  const fn = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    calls.push(url);
    if (url.endsWith("/projects")) return { ok: true, status: 200, json: async () => projects } as Response;
    if (url.includes("/business-metrics")) {
      if (fail) return { ok: false, status: 500, json: async () => ({ message: "指标服务异常" }) } as Response;
      return { ok: true, status: 200, json: async () => metricsPayload } as Response;
    }
    return { ok: false, status: 404, json: async () => ({}) } as Response;
  });
  vi.stubGlobal("fetch", fn);
  return calls;
}

describe("BusinessMetricsPanel", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("AP-308: 展示积压、Agent 成功率/耗时、状态停留时长与按日趋势", async () => {
    const calls = mockFetch();
    render(<BusinessMetricsPanel />);
    const section = await screen.findByRole("region", { name: "业务指标面板" });
    expect(await within(section).findByText("状态停留时长")).toBeInTheDocument();
    expect(within(section).getByTestId("metric-backlog")).toHaveTextContent("4");
    expect(within(section).getByTestId("metric-success-rate")).toHaveTextContent("83.3%");
    expect(within(section).getByTestId("metric-avg-minutes")).toHaveTextContent("1 小时");
    // 状态停留表：平均 5.5 小时 / P50 4.2 小时 / 0.75 小时显示为 45 分钟。
    expect(within(section).getAllByText("5.5 小时").length).toBeGreaterThan(0);
    expect(within(section).getAllByText("45 分钟").length).toBeGreaterThan(0);
    // 趋势表：日期 2026-12-29、成功率 100.0%、95 分钟 → 1 小时 35 分。
    expect(within(section).getByText("2026-12-29")).toBeInTheDocument();
    expect(within(section).getAllByText("100.0%").length).toBeGreaterThan(0);
    expect(within(section).getByText("1 小时 35 分")).toBeInTheDocument();
    expect(calls.some((url) => url.includes("/business-metrics?days=14") && !url.includes("projectKey"))).toBe(true);
    // AP-308 追修：已关闭列不进入当前积压条形图（避免大量已关闭工单压扁未关闭列的条形），仅在标题说明。
    const backlogList = within(section).getByRole("list", { name: "当前积压分布" });
    expect(within(backlogList).getByText("Todo")).toBeInTheDocument();
    expect(within(backlogList).queryByText("Closed")).toBeNull();
    expect(within(section).getByText(/已关闭列 20 不计入/)).toBeInTheDocument();

    expect(formatHours(0.75)).toBe("45 分钟");
    expect(formatHours(12.8)).toBe("12.8 小时");
    expect(formatMinutes(95)).toBe("1 小时 35 分");
    expect(formatMinutes(25)).toBe("25.0 分钟");
    expect(formatRate(0.8333)).toBe("83.3%");
  });

  it("AP-308: 切换项目与时间范围后带参数重新查询", async () => {
    const calls = mockFetch();
    render(<BusinessMetricsPanel />);
    await screen.findByText("状态停留时长");

    fireEvent.change(screen.getByRole("combobox", { name: "按项目筛选业务指标" }), { target: { value: "AP" } });
    await waitFor(() =>
      expect(calls.some((url) => url.includes("projectKey=AP") && url.includes("days=14"))).toBe(true),
    );

    fireEvent.change(screen.getByRole("combobox", { name: "按时间范围筛选业务指标" }), { target: { value: "30" } });
    await waitFor(() =>
      expect(calls.some((url) => url.includes("projectKey=AP") && url.includes("days=30"))).toBe(true),
    );
  });

  it("AP-308: 接口失败时展示错误提示", async () => {
    mockFetch(metrics, true);
    render(<BusinessMetricsPanel />);
    expect(await screen.findByRole("alert")).toHaveTextContent("指标服务异常");
  });
});
