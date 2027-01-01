import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ApiPerformanceSettings from "./api-performance-settings";

const payload = {
  summary: {
    totalCalls: 4,
    failedCalls: 1,
    averageMs: 450,
    p50Ms: 200,
    p95Ms: 1200,
    p99Ms: 1200,
    maxMs: 1200,
    slowCalls: 1,
  },
  endpoints: [
    {
      method: "GET",
      path: "/api/issues/{issueId:int}",
      calls: 2,
      failedCalls: 0,
      averageMs: 200,
      p50Ms: 100,
      p95Ms: 300,
      p99Ms: 300,
      maxMs: 300,
      lastSeenAtUtc: "2026-12-24T05:00:00Z",
    },
  ],
  slowRequests: [
    {
      requestedAtUtc: "2026-12-24T05:00:00Z",
      method: "POST",
      path: "/api/issues",
      queryString: "?page=1",
      durationMs: 1200,
      statusCode: 500,
    },
  ],
  truncated: false,
  total: 1,
  page: 1,
  pageSize: 10,
  totalPages: 1,
};

describe("ApiPerformanceSettings", () => {
  beforeEach(() => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => ({
        ok: true,
        status: 200,
        json: async () => (init?.method === "DELETE" ? { range: "7d", deleted: 12, scope: "api" } : payload),
      })),
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AP-149: 展示响应速度摘要、按接口统计与最慢请求", async () => {
    render(<ApiPerformanceSettings />);

    const section = await screen.findByRole("region", { name: "API 响应速度统计" });
    expect(within(section).getByText("450 ms")).toBeInTheDocument();
    expect(within(section).getByText("/api/issues/{issueId:int}")).toBeInTheDocument();
    expect(within(section).getByText("最慢请求（Top 1）")).toBeInTheDocument();
    expect(within(section).getAllByText("1.20 s").length).toBeGreaterThan(0);
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/performance?"), expect.anything());
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain("range=24h");
  });

  it("AP-149: 时间范围、搜索和刷新会重新查询统计接口", async () => {
    render(<ApiPerformanceSettings />);
    await screen.findByText("/api/issues/{issueId:int}");

    fireEvent.change(screen.getByRole("combobox", { name: "统计时间范围" }), { target: { value: "1h" } });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(String(vi.mocked(fetch).mock.calls[1][0])).toContain("range=1h");

    fireEvent.change(screen.getByRole("searchbox", { name: "搜索 API 接口" }), { target: { value: "issues" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(String(vi.mocked(fetch).mock.calls[2][0])).toContain("search=issues");

    fireEvent.click(screen.getByRole("button", { name: "刷新统计" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
  });

  it("AP-342 追修: 性能统计页不再展示数据清理入口，也不调用删除接口", async () => {
    render(<ApiPerformanceSettings />);
    await screen.findByText("/api/issues/{issueId:int}");

    expect(screen.queryByText("清理历史数据")).toBeNull();
    expect(screen.queryByRole("combobox", { name: "清理时间范围" })).toBeNull();
    expect(screen.queryByRole("button", { name: "清理历史日志" })).toBeNull();
    expect(vi.mocked(fetch).mock.calls.some((call) => call[1]?.method === "DELETE")).toBe(false);
  });

  it("AP-169: 点击表头列可切换升/降序排序并带上 sortBy/sortDir 重新查询", async () => {
    render(<ApiPerformanceSettings />);
    await screen.findByText("/api/issues/{issueId:int}");

    // 默认按 P95 倒序。
    expect(screen.getByRole("columnheader", { name: /P95/ }).getAttribute("aria-sort")).toBe("descending");

    fireEvent.click(screen.getByRole("button", { name: "按调用次数排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    let url = String(vi.mocked(fetch).mock.calls[1][0]);
    expect(url).toContain("sortBy=calls");
    expect(url).toContain("sortDir=desc");
    expect(screen.getByRole("columnheader", { name: /调用次数/ }).getAttribute("aria-sort")).toBe("descending");

    fireEvent.click(screen.getByRole("button", { name: "按调用次数排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    url = String(vi.mocked(fetch).mock.calls[2][0]);
    expect(url).toContain("sortBy=calls");
    expect(url).toContain("sortDir=asc");
    expect(screen.getByRole("columnheader", { name: /调用次数/ }).getAttribute("aria-sort")).toBe("ascending");

    // 文本列首次点击默认升序。
    fireEvent.click(screen.getByRole("button", { name: "按API 接口排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    url = String(vi.mocked(fetch).mock.calls[3][0]);
    expect(url).toContain("sortBy=path");
    expect(url).toContain("sortDir=asc");

    // 每列都提供可点击排序表头。
    const headers = ["API 接口", "方法", "调用次数", "失败", "平均", "P50", "P95", "P99", "最大", "最近调用"];
    headers.forEach((label) => {
      expect(screen.getByRole("button", { name: `按${label}排序` })).toBeInTheDocument();
    });
  });
});
