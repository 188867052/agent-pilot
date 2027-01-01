import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import SystemAlertSettings from "./system-alert-settings";

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SystemAlertSettings />
    </QueryClientProvider>,
  );
}

describe("SystemAlertSettings (AP-296)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("AP-296: 展示系统告警列表并可单条确认", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      if (url.includes("/alerts/7/ack")) {
        return new Response(JSON.stringify({ id: 7, status: "acknowledged" }), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }
      return new Response(
        JSON.stringify({
          items: [
            {
              id: 7,
              type: "slow_calls",
              severity: "warning",
              title: "慢调用数量超过阈值",
              message: "最近 5 分钟出现 6 次慢调用",
              status: "open",
              createdAtUtc: "2026-12-29T05:00:00Z",
              acknowledgedAtUtc: null,
              acknowledgedBy: null,
            },
          ],
          total: 1,
          page: 1,
          pageSize: 50,
          totalPages: 1,
          openCount: 1,
          lastEvaluatedAtUtc: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    renderPanel();

    expect(await screen.findByText("慢调用数量超过阈值")).toBeInTheDocument();
    expect(screen.getByText("慢调用")).toBeInTheDocument();
    expect(screen.getByText("未确认")).toBeInTheDocument();
    expect(screen.getByTestId("alert-open-count")).toHaveTextContent("1");
    expect(screen.getByTestId("alert-critical-count")).toHaveTextContent("0");

    fireEvent.click(screen.getByRole("button", { name: "确认" }));

    await waitFor(() =>
      expect(calls.some((call) => call.url.includes("/alerts/7/ack") && call.method === "POST")).toBe(true),
    );
    expect(await screen.findByText("已确认该告警。")).toBeInTheDocument();
  });

  it("AP-347: 已恢复告警显示已恢复徽章与发生次数，不提供确认按钮", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(
        JSON.stringify({
          items: [
            {
              id: 11,
              type: "database_growth",
              severity: "warning",
              title: "数据库增长告警",
              message: "日志占比 324.8%",
              status: "resolved",
              createdAtUtc: "2026-12-30T00:00:00Z",
              acknowledgedAtUtc: null,
              acknowledgedBy: null,
              occurrenceCount: 12,
              lastOccurredAtUtc: "2026-12-30T08:00:00Z",
              resolvedAtUtc: "2026-12-30T08:10:00Z",
            },
            {
              id: 12,
              type: "slow_calls",
              severity: "warning",
              title: "慢调用告警",
              message: "6 次",
              status: "open",
              createdAtUtc: "2026-12-30T00:00:00Z",
              acknowledgedAtUtc: null,
              acknowledgedBy: null,
              occurrenceCount: 3,
              lastOccurredAtUtc: "2026-12-30T09:00:00Z",
              resolvedAtUtc: null,
            },
          ],
          total: 2,
          page: 1,
          pageSize: 50,
          totalPages: 1,
          openCount: 1,
          lastEvaluatedAtUtc: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );

    renderPanel();

    expect(await screen.findByText("已恢复")).toBeInTheDocument();
    expect(screen.getByText("共 12 次")).toBeInTheDocument();
    expect(screen.getByText("共 3 次")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "确认" })).toHaveLength(1);
    expect(screen.getByTestId("alert-open-count")).toHaveTextContent("1");
  });

  it("AP-296: 接口失败展示错误信息", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      new Response(JSON.stringify({ message: "加载失败" }), {
        status: 500,
        headers: { "Content-Type": "application/json" },
      }),
    );
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("加载失败");
  });

  it("AP-354: 系统告警列表分页，切换每页条数会按新参数查询并保存分页设置", async () => {
    window.localStorage.clear();
    const urls: string[] = [];
    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      urls.push(String(input));
      const page = Number(new URL(String(input), "http://localhost").searchParams.get("page") ?? "1");
      const pageSize = Number(new URL(String(input), "http://localhost").searchParams.get("pageSize") ?? "20");
      return new Response(
        JSON.stringify({
          items: [
            {
              id: page,
              type: "slow_calls",
              severity: "warning",
              title: `告警 ${page}`,
              message: "m",
              status: "open",
              createdAtUtc: "2026-12-29T05:00:00Z",
              acknowledgedAtUtc: null,
              acknowledgedBy: null,
            },
          ],
          total: 45,
          page,
          pageSize,
          totalPages: Math.ceil(45 / pageSize),
          openCount: 45,
          lastEvaluatedAtUtc: null,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      );
    });

    renderPanel();
    expect(await screen.findByText("告警 1")).toBeInTheDocument();
    expect(urls[0]).toContain("/api/alerts?status=&page=1&pageSize=20");
    expect(screen.getByText("第 1 / 3 页")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "下一页" }));
    expect(await screen.findByText("告警 2")).toBeInTheDocument();
    expect(urls.some((url) => url.includes("page=2&pageSize=20"))).toBe(true);

    fireEvent.change(screen.getByRole("combobox", { name: "每页告警数" }), { target: { value: "50" } });
    expect(await screen.findByText("第 1 / 1 页")).toBeInTheDocument();
    expect(urls.some((url) => url.includes("page=1&pageSize=50"))).toBe(true);
    expect(JSON.parse(window.localStorage.getItem("jl:settings-pagination")!).systemAlerts).toBe(50);
  });
});
