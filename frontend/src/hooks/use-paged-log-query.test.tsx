import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { usePagedLogQuery } from "./use-paged-log-query";

interface Row {
  id: number;
}

interface Page {
  items: Row[];
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

const calls: string[] = [];

function mockFetch() {
  calls.length = 0;
  return vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    calls.push(String(input));
    const body: Page = { items: [{ id: 1 }], total: 1, page: 1, pageSize: 20, totalPages: 1 };
    return new Response(JSON.stringify(body), { status: 200, headers: { "Content-Type": "application/json" } });
  });
}

const timeDesc = (key: string): "asc" | "desc" => (key === "time" ? "desc" : "asc");

describe("usePagedLogQuery", () => {
  afterEach(() => vi.restoreAllMocks());

  it("AP-277: 首次按默认排序与第 1 页拉取，筛选参数按传入顺序排在查询串最前", async () => {
    mockFetch();
    const { result } = renderHook(() =>
      usePagedLogQuery<Page>("/logs", {
        defaultSortDir: timeDesc,
        initialSortBy: "time",
        initialPageSize: 20,
        filters: { range: "24h", mcp: "true" },
      }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(calls).toHaveLength(1);
    expect(calls[0]).toBe("/api/logs?range=24h&mcp=true&search=&sortBy=time&sortDir=desc&page=1&pageSize=20");
    expect(result.current.data?.items).toEqual([{ id: 1 }]);
  });

  it("AP-277: 表头点击同一列切换升降序、切换新列用该列默认方向，并回到第 1 页", async () => {
    mockFetch();
    const { result } = renderHook(() =>
      usePagedLogQuery<Page>("/logs", {
        defaultSortDir: timeDesc,
        initialSortBy: "time",
        initialPageSize: 20,
      }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.sortIndicator("time")).toBe("↓");

    act(() => result.current.toggleSort("time"));
    await waitFor(() => expect(result.current.sortDir).toBe("asc"));
    expect(result.current.sortIndicator("time")).toBe("↑");
    await waitFor(() => expect(calls.some((url) => url.includes("sortBy=time&sortDir=asc&page=1"))).toBe(true));

    act(() => result.current.toggleSort("method"));
    await waitFor(() => expect(result.current.sortBy).toBe("method"));
    expect(result.current.sortDir).toBe("asc");
    expect(result.current.sortIndicator("method")).toBe("↑");
    expect(result.current.sortIndicator("time")).toBe("↕");

    act(() => result.current.changeSortBy("path"));
    await waitFor(() => expect(result.current.sortBy).toBe("path"));
  });

  it("AP-277: 搜索回第 1 页并按去空格后的关键词查询；切换每页条数重置页码；reload 重新拉当前页", async () => {
    mockFetch();
    const { result } = renderHook(() =>
      usePagedLogQuery<Page>("/person", {
        defaultSortDir: timeDesc,
        initialSortBy: "time",
        initialPageSize: 20,
      }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));

    act(() => result.current.setPage(3));
    await waitFor(() => expect(calls.some((url) => url.includes("page=3&pageSize=20"))).toBe(true));

    act(() => result.current.setSearch("  agent  "));
    act(() => result.current.submitSearch({ preventDefault: () => undefined } as unknown as never));
    await waitFor(() =>
      expect(calls.some((url) => url.includes("search=agent&sortBy=time&sortDir=desc&page=1&pageSize=20"))).toBe(true),
    );
    expect(result.current.page).toBe(1);

    act(() => result.current.changePageSize(50));
    await waitFor(() => expect(calls.some((url) => url.includes("page=1&pageSize=50"))).toBe(true));

    const before = calls.length;
    act(() => result.current.reload());
    await waitFor(() => expect(calls.length).toBe(before + 1));
  });

  it("AP-277: fixedPageSize 固定每页条数（MCP 调用日志每页 10 条）", async () => {
    mockFetch();
    const { result } = renderHook(() =>
      usePagedLogQuery<Page>("/logs", {
        defaultSortDir: timeDesc,
        initialSortBy: "time",
        fixedPageSize: 10,
        filters: { range: "24h", mcp: "true" },
      }),
    );
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.pageSize).toBe(10);
    expect(calls[0]).toContain("pageSize=10");
  });
});
