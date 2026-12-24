import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ApiLogSettings from "./api-log-settings";

const payload = {
  items: [{
    id: 12,
    requestedAtUtc: "2026-12-24T05:00:00Z",
    method: "GET",
    path: "/api/issues/2697",
    queryString: "?expand=comments",
    routeTemplate: "/api/issues/{issueId:int}",
    statusCode: 200,
    durationMs: 42,
    succeeded: true
  }],
  total: 1,
  page: 1,
  pageSize: 20,
  totalPages: 1,
  stats: { totalCalls: 1, failedCalls: 0, averageDurationMs: 42, callsToday: 1 }
};

describe("ApiLogSettings", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => payload
    })));
  });

  afterEach(() => vi.unstubAllGlobals());

  it("AP-151: 展示 API 日志摘要与请求记录列表", async () => {
    render(<ApiLogSettings />);
    const section = await screen.findByRole("region", { name: "API 日志列表" });
    expect(within(section).getAllByText("42 ms").length).toBeGreaterThan(0);
    expect(within(section).getByText("/api/issues/{issueId:int}")).toBeInTheDocument();
    expect(within(section).getByText("200")).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining("/api/logs?"), expect.anything());
  });

  it("AP-151: 筛选方法与结果会重新查询日志接口", async () => {
    render(<ApiLogSettings />);
    await screen.findByText("/api/issues/{issueId:int}");

    fireEvent.change(screen.getByRole("combobox", { name: "请求方法" }), { target: { value: "POST" } });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    expect(String(vi.mocked(fetch).mock.calls[1][0])).toContain("method=POST");

    fireEvent.change(screen.getByRole("combobox", { name: "请求结果" }), { target: { value: "failed" } });
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    expect(String(vi.mocked(fetch).mock.calls[2][0])).toContain("result=failed");
  });

  it("AP-170: 点击表头列可切换升/降序排序并带上 sortBy/sortDir 重新查询", async () => {
    render(<ApiLogSettings />);
    await screen.findByText("/api/issues/{issueId:int}");

    // 默认按时间倒序。
    expect(screen.getByRole("columnheader", { name: /时间/ }).getAttribute("aria-sort")).toBe("descending");

    fireEvent.click(screen.getByRole("button", { name: "按耗时排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(2));
    let url = String(vi.mocked(fetch).mock.calls[1][0]);
    expect(url).toContain("sortBy=duration");
    expect(url).toContain("sortDir=desc");
    expect(screen.getByRole("columnheader", { name: /耗时/ }).getAttribute("aria-sort")).toBe("descending");

    fireEvent.click(screen.getByRole("button", { name: "按耗时排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(3));
    url = String(vi.mocked(fetch).mock.calls[2][0]);
    expect(url).toContain("sortBy=duration");
    expect(url).toContain("sortDir=asc");

    fireEvent.click(screen.getByRole("button", { name: "按路径排序" }));
    await waitFor(() => expect(fetch).toHaveBeenCalledTimes(4));
    url = String(vi.mocked(fetch).mock.calls[3][0]);
    expect(url).toContain("sortBy=path");
    expect(url).toContain("sortDir=asc");

    ["时间", "方法", "路径", "状态码", "耗时", "参数"].forEach((label) =>
      expect(screen.getByRole("button", { name: `按${label}排序` })).toBeInTheDocument());
  });
});
