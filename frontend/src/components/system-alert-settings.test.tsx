import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import SystemAlertSettings from "./system-alert-settings";

function renderPanel() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <SystemAlertSettings />
    </QueryClientProvider>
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
        return new Response(JSON.stringify({ id: 7, status: "acknowledged" }), { status: 200, headers: { "Content-Type": "application/json" } });
      }
      return new Response(JSON.stringify({
        items: [
          { id: 7, type: "slow_calls", severity: "warning", title: "慢调用数量超过阈值", message: "最近 5 分钟出现 6 次慢调用", status: "open", createdAtUtc: "2026-12-29T05:00:00Z", acknowledgedAtUtc: null, acknowledgedBy: null }
        ],
        total: 1, page: 1, pageSize: 50, totalPages: 1, openCount: 1, lastEvaluatedAtUtc: null
      }), { status: 200, headers: { "Content-Type": "application/json" } });
    });

    renderPanel();

    expect(await screen.findByText("慢调用数量超过阈值")).toBeInTheDocument();
    expect(screen.getByText("慢调用")).toBeInTheDocument();
    expect(screen.getByText("未确认")).toBeInTheDocument();
    expect(screen.getByTestId("alert-open-count")).toHaveTextContent("1");
    expect(screen.getByTestId("alert-critical-count")).toHaveTextContent("0");

    fireEvent.click(screen.getByRole("button", { name: "确认" }));

    await waitFor(() => expect(calls.some((call) => call.url.includes("/alerts/7/ack") && call.method === "POST")).toBe(true));
    expect(await screen.findByText("已确认该告警。")).toBeInTheDocument();
  });

  it("AP-296: 接口失败展示错误信息", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response(JSON.stringify({ message: "加载失败" }), { status: 500, headers: { "Content-Type": "application/json" } }));
    renderPanel();
    expect(await screen.findByRole("alert")).toHaveTextContent("加载失败");
  });
});
