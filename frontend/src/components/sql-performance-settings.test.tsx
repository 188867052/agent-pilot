import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SqlPerformanceSettings from "./sql-performance-settings";

const payload = {
  summary: {
    totalExecutions: 4,
    failedExecutions: 1,
    averageMs: 250,
    p50Ms: 200,
    p95Ms: 400,
    p99Ms: 400,
    maxMs: 400,
    slowExecutions: 0,
    objectCount: 1,
  },
  objects: [
    {
      objectType: "StoredProcedure",
      objectName: "dbo.spAp346Probe",
      executions: 4,
      failedExecutions: 1,
      averageMs: 250,
      p50Ms: 200,
      p95Ms: 400,
      p99Ms: 400,
      maxMs: 400,
      lastExecutedAtUtc: "2026-12-30T08:00:00Z",
    },
  ],
  slowExecutions: [
    {
      executedAtUtc: "2026-12-30T08:00:00Z",
      objectType: "StoredProcedure",
      objectName: "dbo.spAp346Probe",
      durationMs: 400,
      succeeded: false,
      operation: "SELECT",
      errorMessage: "probe failure",
    },
  ],
  total: 1,
  page: 1,
  pageSize: 10,
  totalPages: 1,
};

describe("AP-346 SQL 性能统计", () => {
  beforeEach(() =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => payload })),
    ),
  );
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

  it("展示 SQL 语句与函数等全部 SQL 类型", async () => {
    const allSql = {
      ...payload,
      summary: { ...payload.summary, totalExecutions: 9, objectCount: 3 },
      objects: [
        ...payload.objects,
        {
          objectType: "Sql",
          objectName: "SELECT [i].[Id] FROM [dbo].[Issues] AS [i] WHERE [i].[Id] = @p0",
          executions: 4,
          failedExecutions: 0,
          averageMs: 3,
          p50Ms: 2,
          p95Ms: 8,
          p99Ms: 9,
          maxMs: 9,
          lastExecutedAtUtc: "2026-12-30T08:00:00Z",
        },
        {
          objectType: "Function",
          objectName: "dbo.fnAp346Probe",
          executions: 1,
          failedExecutions: 0,
          averageMs: 1,
          p50Ms: 1,
          p95Ms: 1,
          p99Ms: 1,
          maxMs: 1,
          lastExecutedAtUtc: "2026-12-30T08:00:00Z",
        },
      ],
      total: 3,
    };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => allSql })),
    );
    render(<SqlPerformanceSettings />);
    expect(await screen.findByText("SQL 语句")).toBeInTheDocument();
    expect(screen.getByText("函数")).toBeInTheDocument();
    expect(screen.getByText(/全部 SQL 执行情况/)).toBeInTheDocument();
    expect(screen.getByText("SELECT [i].[Id] FROM [dbo].[Issues] AS [i] WHERE [i].[Id] = @p0")).toBeInTheDocument();
    expect(screen.getByPlaceholderText("搜索存储过程、视图、函数或 SQL 语句")).toBeInTheDocument();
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

  it("AP-354: 每页条数切换后按新条数查询并保存到分页设置", async () => {
    window.localStorage.clear();
    render(<SqlPerformanceSettings />);
    await screen.findAllByText("dbo.spAp346Probe");
    expect(String(vi.mocked(fetch).mock.calls[0][0])).toContain("pageSize=10");

    fireEvent.change(screen.getByRole("combobox", { name: "每页对象数" }), { target: { value: "50" } });
    await waitFor(() => expect(String(vi.mocked(fetch).mock.calls.at(-1)![0])).toContain("pageSize=50"));
    expect(JSON.parse(window.localStorage.getItem("jl:settings-pagination")!).sqlPerformance).toBe(50);
  });
});
