import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SqlPerformanceSettings from "./sql-performance-settings";

const payload = {
  summary: { totalExecutions: 4, failedExecutions: 1, averageMs: 250, p50Ms: 200, p95Ms: 400, p99Ms: 400, maxMs: 400, slowExecutions: 0, objectCount: 1 },
  objects: [{ objectType: "StoredProcedure", objectName: "dbo.spAp346Probe", executions: 4, failedExecutions: 1, averageMs: 250, p50Ms: 200, p95Ms: 400, p99Ms: 400, maxMs: 400, lastExecutedAtUtc: "2026-12-30T08:00:00Z" }],
  slowExecutions: [{ executedAtUtc: "2026-12-30T08:00:00Z", objectType: "StoredProcedure", objectName: "dbo.spAp346Probe", durationMs: 400, succeeded: false, operation: "SELECT", errorMessage: "probe failure" }],
  total: 1, page: 1, pageSize: 10, totalPages: 1
};

describe("AP-346 SQL 性能统计", () => {
  beforeEach(() => vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, status: 200, json: async () => payload }))));
  afterEach(() => vi.unstubAllGlobals());

  it("展示全项目 SQL 摘要、对象统计与最慢执行，不展示参数", async () => {
    render(<SqlPerformanceSettings />);
    expect(await screen.findByRole("region", { name: "SQL 性能统计" })).toBeInTheDocument();
    expect(screen.getAllByText("250 ms").length).toBeGreaterThan(0);
    expect(screen.getAllByText("dbo.spAp346Probe").length).toBeGreaterThan(0);
    expect(screen.getByText("最慢执行（Top 1）")).toBeInTheDocument();
    expect(screen.queryByText(/Password|do-not-expose/)).toBeNull();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/sql-performance?"), expect.anything());
  });

  it("时间范围、搜索、排序与分页参数可重新查询", async () => {
    render(<SqlPerformanceSettings />);
    await screen.findAllByText("dbo.spAp346Probe");
    fireEvent.change(screen.getByRole("combobox", { name: "SQL 统计时间范围" }), { target: { value: "7d" } });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(String(vi.mocked(fetch).mock.calls[1][0])).toContain("range=7d");
    fireEvent.change(screen.getByRole("searchbox", { name: "搜索数据库对象" }), { target: { value: "spAp346" } });
    fireEvent.click(screen.getByRole("button", { name: "搜索" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(String(vi.mocked(fetch).mock.calls[2][0])).toContain("search=spAp346");
    fireEvent.click(screen.getByRole("button", { name: "按执行次数排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    expect(String(vi.mocked(fetch).mock.calls[3][0])).toContain("sortBy=executions");
  });
});
