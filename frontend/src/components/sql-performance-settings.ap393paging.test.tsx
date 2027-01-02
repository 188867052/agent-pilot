import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import SqlPerformanceSettings, { truncateError } from "./sql-performance-settings";

const makeSlow = (index: number, errorMessage: string | null = null) => ({
  executedAtUtc: `2026-12-30T08:${String(index).padStart(2, "0")}:00Z`,
  objectType: "StoredProcedure",
  objectName: `dbo.spSlow${index}`,
  durationMs: 400 + index,
  succeeded: errorMessage === null,
  operation: "SELECT",
  errorMessage,
});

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
      objectName: "dbo.spAp393Probe",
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
  slowExecutions: [makeSlow(0)],
  total: 1,
  page: 1,
  pageSize: 10,
  totalPages: 1,
};

describe("AP-393 第三轮：最慢执行分页与错误列限长弹窗", () => {
  beforeEach(() =>
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => payload })),
    ),
  );
  afterEach(() => vi.unstubAllGlobals());

  it("truncateError 按字符截断并追加省略号，未超长原样保留", () => {
    expect(truncateError(null)).toBe("—");
    expect(truncateError("short error")).toBe("short error");
    expect(truncateError("x".repeat(49), 48)).toBe(`${"x".repeat(48)}…`);
    expect(truncateError("中文".repeat(24), 48)).toBe("中文".repeat(24));
    expect(Array.from(truncateError("中".repeat(50), 48))).toHaveLength(49);
  });

  it("最慢执行默认每页 10 条并支持上一页/下一页", async () => {
    const many = { ...payload, slowExecutions: Array.from({ length: 23 }, (_, i) => makeSlow(i)) };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => many })),
    );
    render(<SqlPerformanceSettings />);
    const table = await screen.findByRole("table", { name: "最慢 SQL 执行" });
    // 默认第 1 页仅 10 行
    expect(within(table).getAllByRole("row")).toHaveLength(11);
    expect(within(table).queryByText("dbo.spSlow10")).toBeNull();
    expect(within(table).getByText("dbo.spSlow9")).toBeInTheDocument();

    const pager = screen.getByText(/每页 10 条/).parentElement as HTMLElement;
    fireEvent.click(within(pager).getByRole("button", { name: "下一页" }));
    expect(within(table).getByText("dbo.spSlow10")).toBeInTheDocument();
    expect(within(table).queryByText("dbo.spSlow9")).toBeNull();
    expect(within(pager).getByText(/第 2 \/ 3 页/)).toBeInTheDocument();

    fireEvent.click(within(pager).getByRole("button", { name: "下一页" }));
    expect(within(table).getByText("dbo.spSlow22")).toBeInTheDocument();
    expect(within(table).getAllByRole("row")).toHaveLength(4); // 表头 + 3 行
    expect(within(pager).getByRole("button", { name: "下一页" })).toBeDisabled();

    fireEvent.click(within(pager).getByRole("button", { name: "上一页" }));
    expect(within(pager).getByText(/第 2 \/ 3 页/)).toBeInTheDocument();
  });

  it("错误列超长文本截断，点击后在弹窗中显示完整错误", async () => {
    const longError = `${"System.InvalidOperationException: 连接已关闭 "}${"详情".repeat(30)}-TAIL-MARKER`;
    const withError = { ...payload, slowExecutions: [makeSlow(0, longError)] };
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, status: 200, json: async () => withError })),
    );
    render(<SqlPerformanceSettings />);
    const table = await screen.findByRole("table", { name: "最慢 SQL 执行" });

    // 单元格内显示截断文本（不包含尾部标记）
    const trigger = within(table).getByRole("button", { name: "查看完整错误信息：dbo.spSlow0" });
    expect(trigger.textContent).toContain("…");
    expect(trigger.textContent).not.toContain("TAIL-MARKER");

    // 点击后弹窗出现，展示完整内容
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: "错误详情" });
    expect(within(dialog).getByText((content) => content.includes("TAIL-MARKER"))).toBeInTheDocument();
    expect(within(dialog).getByRole("button", { name: "关闭" })).toBeInTheDocument();

    // Esc 可关闭弹窗
    fireEvent.keyDown(window, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "错误详情" })).toBeNull());
  });
});
